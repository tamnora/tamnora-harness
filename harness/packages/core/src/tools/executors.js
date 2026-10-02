import { readFile, writeFile, mkdir, stat, readdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { resolveInRoot, toRel } from './paths.js';
import { globToRegExp, walkFiles } from './glob.js';
import { diffLines } from './diff.js';

const MAX_READ_LINES = 2000;
const MAX_LIST = 500;
const MAX_GLOB = 500;
const MAX_GREP = 300;
const MAX_GREP_FILE_BYTES = 2_000_000;
const MAX_BASH_OUTPUT = 100_000;
const FETCH_TIMEOUT_MS = 20000;
const MAX_FETCH_CHARS = 200_000;

function isBlockedHost(hostname) {
  const h = String(hostname ?? '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  if (h === '::1' || h === '0.0.0.0') return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 127 || a === 10 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

export async function fetchUrlTool(_root, { url, maxLength } = {}) {
  let target;
  try {
    target = new URL(String(url ?? ''));
  } catch {
    return 'Error: URL inválida.';
  }
  if (!/^https?:$/.test(target.protocol)) return 'Error: solo se permite http/https.';
  if (isBlockedHost(target.hostname)) return `Error: host bloqueado (${target.hostname}).`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(target.toString(), {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'tamnora-harness (+https://github.com/tamnora/tamnora-harness)',
        Accept: '*/*',
      },
    });
    const type = res.headers.get('content-type') || '';
    const limit = Math.min(Math.max(Number(maxLength) || 20000, 500), MAX_FETCH_CHARS);
    const text = await res.text();
    const body = text.slice(0, limit);
    const truncated = text.length > limit ? `\n[... truncado ${text.length - limit} caracteres]` : '';
    return `${res.status} ${res.statusText || ''} · ${type || 'sin content-type'} · ${target.toString()}\n\n${body}${truncated}`;
  } catch (err) {
    if (err?.name === 'AbortError') return `Error: timeout (${FETCH_TIMEOUT_MS / 1000}s) al pedir ${target}.`;
    return `Error de red al pedir ${target}: ${err?.message ?? err}`;
  } finally {
    clearTimeout(timer);
  }
}

export async function readTool(root, { path: p, offset, limit } = {}) {
  const abs = resolveInRoot(root, p);
  let text;
  try {
    text = await readFile(abs, 'utf8');
  } catch (err) {
    return `Error leyendo ${toRel(root, abs)}: ${err.message}`;
  }
  const lines = text.split('\n');
  const start = Math.max(0, (Number(offset) || 1) - 1);
  const count = Number.isFinite(Number(limit)) ? Number(limit) : MAX_READ_LINES;
  const slice = lines.slice(start, start + count);
  const numbered = slice
    .map((line, i) => `${String(start + i + 1).padStart(5)}| ${line}`)
    .join('\n');
  const truncated = start + count < lines.length;
  return (
    `${toRel(root, abs)} (${lines.length} líneas)\n${numbered}` +
    (truncated ? `\n[... truncado en ${start + count} de ${lines.length} líneas]` : '')
  );
}

export async function writeTool(root, { path: p, content } = {}) {
  const abs = resolveInRoot(root, p);
  let previous = null;
  try {
    previous = await readFile(abs, 'utf8');
  } catch {
    previous = null;
  }
  try {
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, content ?? '', 'utf8');
  } catch (err) {
    return `Error escribiendo ${toRel(root, abs)}: ${err.message}`;
  }
  const rel = toRel(root, abs);
  const head = previous === null
    ? `Creado ${rel} (${Buffer.byteLength(content ?? '')} bytes)`
    : `Escrito ${rel} (${Buffer.byteLength(content ?? '')} bytes)`;
  const diff = diffLines(previous ?? '', content ?? '');
  return diff ? `${head}\n${diff}` : head;
}

function countOccurrences(text, needle) {
  if (!needle) return 0;
  let count = 0;
  let index = text.indexOf(needle);
  while (index !== -1) {
    count++;
    index = text.indexOf(needle, index + needle.length);
  }
  return count;
}

export async function editTool(root, { path: p, oldString, newString, replaceAll } = {}) {
  const abs = resolveInRoot(root, p);
  if (!oldString) return 'Error: falta "oldString".';
  let text;
  try {
    text = await readFile(abs, 'utf8');
  } catch (err) {
    return `Error leyendo ${toRel(root, abs)}: ${err.message}`;
  }
  const count = countOccurrences(text, oldString);
  if (count === 0) return `Error: no se encontró "oldString" en ${toRel(root, abs)}.`;
  if (count > 1 && !replaceAll) {
    return `Error: "oldString" aparece ${count} veces en ${toRel(root, abs)}; agregá más contexto o usá replaceAll.`;
  }
  const updated = replaceAll
    ? text.split(oldString).join(newString ?? '')
    : text.replace(oldString, newString ?? '');
  await writeFile(abs, updated, 'utf8');
  const head = `Editado ${toRel(root, abs)}${replaceAll ? ` (${count} reemplazos)` : ''}`;
  const diff = diffLines(text, updated);
  return diff ? `${head}\n${diff}` : head;
}

export async function listTool(root, { path: p } = {}) {
  const abs = resolveInRoot(root, p ?? '.');
  let entries;
  try {
    entries = await readdir(abs, { withFileTypes: true });
  } catch (err) {
    return `Error listando ${toRel(root, abs)}: ${err.message}`;
  }
  const lines = entries
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, MAX_LIST)
    .map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
  return `Contenido de ${toRel(root, abs)}:\n${lines.join('\n') || '(vacío)'}`;
}

export async function globTool(root, { pattern, path: p } = {}) {
  if (!pattern) return 'Error: falta "pattern".';
  const base = resolveInRoot(root, p ?? '.');
  const re = globToRegExp(pattern);
  const results = [];
  for await (const file of walkFiles(base)) {
    const relToBase = path.relative(base, file).split(path.sep).join('/');
    const relToRoot = toRel(root, file);
    if (re.test(relToBase) || re.test(relToRoot)) results.push(relToRoot);
    if (results.length >= MAX_GLOB) break;
  }
  results.sort((a, b) => a.localeCompare(b));
  return results.length ? results.join('\n') : 'Sin coincidencias';
}

export async function grepTool(root, { pattern, include, path: p } = {}) {
  if (!pattern) return 'Error: falta "pattern".';
  let re;
  try {
    re = new RegExp(pattern, 'i');
  } catch (err) {
    return `Error: regex inválida (${err.message}).`;
  }
  const base = resolveInRoot(root, p ?? '.');
  const includeRe = include ? globToRegExp(include) : null;
  const results = [];

  for await (const file of walkFiles(base)) {
    const relToBase = path.relative(base, file).split(path.sep).join('/');
    if (includeRe && !includeRe.test(relToBase) && !includeRe.test(path.basename(file))) continue;
    let text;
    try {
      const info = await stat(file);
      if (info.size > MAX_GREP_FILE_BYTES) continue;
      text = await readFile(file, 'utf8');
    } catch {
      continue;
    }
    if (text.includes('\u0000')) continue;
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (re.test(lines[i])) {
        results.push(`${toRel(root, file)}:${i + 1}: ${lines[i].trim().slice(0, 200)}`);
      }
      if (results.length >= MAX_GREP) break;
    }
    if (results.length >= MAX_GREP) break;
  }

  return results.length ? results.join('\n') : 'Sin coincidencias';
}

export function bashTool(root, { command, timeout } = {}) {
  return new Promise((resolve) => {
    if (!command || typeof command !== 'string') {
      resolve('Error: falta "command".');
      return;
    }
    const seconds = Math.min(Math.max(Number(timeout) || 30, 1), 300);
    let child;
    try {
      child = spawn(command, { cwd: root, shell: true, windowsHide: true });
    } catch (err) {
      resolve(`Error ejecutando el comando: ${err.message}`);
      return;
    }

    let output = '';
    let settled = false;
    const append = (chunk) => {
      if (output.length < MAX_BASH_OUTPUT) output += chunk.toString();
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      resolve(`${output}\n[timeout tras ${seconds}s]\n[exit -1]`);
    }, seconds * 1000);

    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(`Error ejecutando el comando: ${err.message}`);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const truncated = output.length >= MAX_BASH_OUTPUT ? '\n[output truncado]' : '';
      resolve(`${output}${truncated}\n[exit ${code}]`);
    });
  });
}

function runGit(root, args) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn('git', args, { cwd: root, windowsHide: true });
    } catch (err) {
      resolve(`Error ejecutando git: ${err.message}`);
      return;
    }
    let output = '';
    let settled = false;
    const append = (chunk) => {
      if (output.length < MAX_BASH_OUTPUT) output += chunk.toString();
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      resolve(`Error ejecutando git: ${err.message}`);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      const text = output.trim() || '(sin salida)';
      resolve(code === 0 ? text : `${text}\n[exit ${code}]`);
    });
  });
}

export function gitStatusTool(root) {
  return runGit(root, ['status', '--short', '--branch']);
}

export function gitDiffTool(root, { path: p, staged, ref } = {}) {
  const args = ['diff', '--no-color'];
  if (staged) args.push('--staged');
  if (ref) args.push(String(ref));
  if (p) args.push('--', String(p));
  return runGit(root, args);
}

export function gitLogTool(root, { limit } = {}) {
  const count = Math.min(Math.max(Number(limit) || 20, 1), 200);
  return runGit(root, ['log', `-n${count}`, '--oneline', '--decorate']);
}

export async function gitCommitTool(root, { message, files } = {}) {
  if (!message || typeof message !== 'string') return 'Error: falta "message".';
  if (files) {
    const list = Array.isArray(files) ? files : String(files).split(/\s+/).filter(Boolean);
    if (list.length) {
      const added = await runGit(root, ['add', '--', ...list]);
      if (/\[exit [1-9]/.test(added)) return added;
    }
  }
  return runGit(root, ['commit', '-m', message]);
}

export const EXECUTORS = {
  read: readTool,
  write: writeTool,
  edit: editTool,
  list: listTool,
  glob: globTool,
  grep: grepTool,
  bash: bashTool,
  fetch_url: fetchUrlTool,
  git_status: gitStatusTool,
  git_diff: gitDiffTool,
  git_log: gitLogTool,
  git_commit: gitCommitTool,
};
