// Local file access for the browser.
//
// Primary path: File System Access API (Chromium) — the user shares a folder
// through the directory picker and we keep the granted handle for the session.
// Fallback path: a classic <input type="file" webkitdirectory> whose File list
// we keep in memory (works in Firefox/Safari too; read-only).
//
// A web page can never read the disk silently: the user must pick a folder in
// both modes. We only expose safe, read-only helpers.

const MAX_READ_BYTES = 100 * 1024; // 100 KB per read
const MAX_LIST = 300;
const BINARY_SAMPLE = 4096;

let sharedHandle = null; // FileSystemDirectoryHandle
let sharedFiles = null; // { name, files: [{ path, file }] }

export function isLocalFilesSupported() {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

export function getSharedSource() {
  if (sharedHandle) return { type: 'directory', name: sharedHandle.name };
  if (sharedFiles) return { type: 'files', name: sharedFiles.name };
  return null;
}

export function setSharedDirectory(handle) {
  sharedHandle = handle;
  sharedFiles = null;
}

export function clearSharedSource() {
  sharedHandle = null;
  sharedFiles = null;
}

/**
 * Fallback: register a folder selected through <input webkitdirectory>.
 * @param {FileList|File[]} fileList
 */
export function setSharedFiles(fileList) {
  const files = Array.from(fileList ?? []);
  if (files.length === 0) {
    sharedFiles = null;
    return null;
  }
  const root = (files[0].webkitRelativePath || '').split('/')[0] || 'archivos';
  sharedFiles = {
    name: root,
    files: files.map((f) => ({
      path: f.webkitRelativePath ? f.webkitRelativePath.split('/').slice(1).join('/') : f.name,
      file: f,
    })),
  };
  sharedHandle = null;
  return sharedFiles;
}

/** Open the directory picker and remember the granted folder for the session. */
export async function pickDirectory() {
  if (!isLocalFilesSupported()) {
    throw new Error('Este navegador no soporta el acceso a archivos locales (probá Chrome/Edge).');
  }
  // The picker itself grants read access. Do NOT call requestPermission() after
  // it: that call requires transient activation, which the picker already
  // consumed, and throws SecurityError — leaving no handle stored.
  const handle = await window.showDirectoryPicker({ mode: 'read' });
  setSharedDirectory(handle);
  return handle;
}

function safeSegments(path) {
  return String(path ?? '')
    .split(/[\\/]+/)
    .map((s) => s.trim())
    .filter((s) => s && s !== '.')
    .map((s) => {
      if (s === '..') throw new Error('La ruta no puede contener "..".');
      return s;
    });
}

async function resolveDirectory(root, subpath) {
  let dir = root;
  for (const segment of safeSegments(subpath)) {
    dir = await dir.getDirectoryHandle(segment);
  }
  return dir;
}

async function resolveFileHandle(root, path) {
  const segments = safeSegments(path);
  if (segments.length === 0) throw new Error('Falta la ruta del archivo.');
  let dir = root;
  for (const segment of segments.slice(0, -1)) {
    dir = await dir.getDirectoryHandle(segment);
  }
  return dir.getFileHandle(segments[segments.length - 1]);
}

function noFolderMessage() {
  return 'Error: no hay ninguna carpeta compartida. Compartila en ⚙ Configuración → Tools → Archivos locales.';
}

function clamp(value, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(1, n), max);
}

/** List entries inside the shared folder (optionally a subpath). */
export async function listFiles(subpath = '', max = MAX_LIST) {
  const limit = clamp(max, MAX_LIST, MAX_LIST);
  const prefix = safeSegments(subpath).join('/');

  if (sharedFiles) {
    const all = sharedFiles.files.map((f) => f.path);
    const scoped = prefix ? all.filter((p) => p === prefix || p.startsWith(`${prefix}/`)) : all;
    const unique = [...new Set(scoped)].slice(0, limit).sort((a, b) => a.localeCompare(b));
    if (unique.length === 0) return `La carpeta /${prefix} está vacía.`;
    return `Contenido de /${prefix}:\n${unique.join('\n')}`;
  }

  if (!sharedHandle) return noFolderMessage();

  try {
    const dir = await resolveDirectory(sharedHandle, prefix);
    const entries = [];
    for await (const [name, entry] of dir.entries()) {
      entries.push(entry.kind === 'directory' ? `${name}/` : name);
      if (entries.length >= limit) break;
    }
    entries.sort((a, b) => a.localeCompare(b));
    if (entries.length === 0) return `La carpeta /${prefix} está vacía.`;
    return `Contenido de /${prefix}:\n${entries.join('\n')}`;
  } catch (err) {
    return `Error listando archivos: ${err?.message ?? err}`;
  }
}

async function formatFile(path, file, maxBytes) {
  const limit = clamp(maxBytes, MAX_READ_BYTES, MAX_READ_BYTES);
  const sample = await file.slice(0, Math.min(BINARY_SAMPLE, limit)).text();
  if (sample.includes('\u0000')) {
    return `El archivo "${path}" parece binario (${file.size} bytes) y no se puede mostrar como texto.`;
  }
  const text = await file.slice(0, limit).text();
  const truncated = file.size > limit;
  return (
    `Archivo: ${path} (${file.size} bytes${truncated ? `, mostrando los primeros ${limit}` : ''})\n\n` +
    text
  );
}

/** Read a text file from the shared folder (relative path). */
export async function readFile(path, maxBytes = MAX_READ_BYTES) {
  if (!path || typeof path !== 'string') return 'Error: falta el parámetro "path".';

  let normalized;
  try {
    normalized = safeSegments(path).join('/');
  } catch (err) {
    return `Error leyendo "${path}": ${err?.message ?? err}`;
  }
  if (!normalized) return 'Error: falta la ruta del archivo.';

  if (sharedFiles) {
    const entry = sharedFiles.files.find((f) => f.path === normalized);
    if (!entry) return `Error leyendo "${path}": no se encontró en la carpeta compartida.`;
    return formatFile(path, entry.file, maxBytes);
  }

  if (!sharedHandle) return noFolderMessage();

  try {
    const fileHandle = await resolveFileHandle(sharedHandle, normalized);
    const file = await fileHandle.getFile();
    return formatFile(path, file, maxBytes);
  } catch (err) {
    return `Error leyendo "${path}": ${err?.message ?? err}`;
  }
}
