import { readFile, writeFile, mkdir, stat, readdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { resolveInRoot, resolveReadable, toRel } from './paths.js';
import { globToRegExp, walkFiles } from './glob.js';
import { diffLines } from './diff.js';
import { captureScreenshot, readConsole } from '../browser/index.js';
import { screenshotsDir } from '../config/home.js';
import { scrubEnv } from '../redact.js';
import { checkHttpUrlResolved, checkPreviewUrl } from '../net/hosts.js';
import { readDocx, readXlsx, readPdf, DOCUMENT_EXTENSIONS } from '../office/index.js';

const MAX_READ_LINES = 2000;
const MAX_LIST = 500;
const MAX_GLOB = 500;
const MAX_GREP = 300;
const MAX_GREP_FILE_BYTES = 2_000_000;
const MAX_BASH_OUTPUT = 100_000;
const FETCH_TIMEOUT_MS = 20000;
const MAX_FETCH_CHARS = 200_000;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  hellip: '\u2026',
  mdash: '\u2014',
  ndash: '\u2013',
  laquo: '\u00ab',
  raquo: '\u00bb',
  middot: '\u00b7',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
};

function isTextualType(type) {
  const t = String(type || '').toLowerCase();
  if (!t) return true;
  return (
    /^text\//.test(t) ||
    /(?:json|xml|xhtml|javascript|ecmascript|yaml|x-yaml|x-sh|urlencoded)/.test(t)
  );
}

function isHtmlType(type) {
  return /text\/html|application\/xhtml/i.test(String(type || ''));
}

function decodeEntities(text) {
  return String(text).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, ent) => {
    if (ent[0] === '#') {
      const code = /^x/i.test(ent.slice(1)) ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return match;
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    }
    const key = ent.toLowerCase();
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, key) ? NAMED_ENTITIES[key] : match;
  });
}

function htmlToText(html) {
  const source = String(html);
  const titleMatch = source.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1]).replace(/\s+/g, ' ').trim() : '';
  const body = decodeEntities(
    source
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|noscript|template|svg|head)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/section|\/article)\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title, body };
}

function isChallenge(status, headers, body) {
  if (/<title>\s*just a moment/i.test(body)) return true;
  if (/cf-challenge|challenge-platform|__cf_chl|turnstile/i.test(body)) return true;
  return status >= 403 && /cloudflare/i.test(headers.get('server') || '');
}

function formatBody(head, text, limit) {
  const body = text.slice(0, limit);
  const truncated = text.length > limit ? `\n[... truncado ${text.length - limit} caracteres]` : '';
  return `${head}\n\n${body}${truncated}`;
}

export async function fetchUrlTool(_root, { url, maxLength, raw } = {}) {
  const checked = await checkHttpUrlResolved(url);
  if (checked.error) return `Error: ${checked.error}`;
  let target = checked.parsed;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    let res;
    for (let hop = 0; ; hop++) {
      res = await fetch(target.toString(), {
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; tamnora-harness; +https://github.com/tamnora/tamnora-harness)',
          Accept: 'text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.5',
          'Accept-Language': 'es,en;q=0.8',
        },
      });
      if (!REDIRECT_STATUS.has(res.status)) break;
      const location = res.headers.get('location');
      if (!location) break;
      if (hop >= MAX_REDIRECTS) return `Error: demasiadas redirecciones (${MAX_REDIRECTS}).`;
      let next;
      try {
        next = new URL(location, target);
      } catch {
        return `Error: redirección inválida (${location}).`;
      }
      if (next.protocol !== 'http:' && next.protocol !== 'https:') {
        return `Error: redirección a un protocolo no permitido (${next.protocol}).`;
      }
      const recheck = await checkHttpUrlResolved(next.toString());
      if (recheck.error) return `Error: ${recheck.error}`;
      try {
        await res.body?.cancel();
      } catch {
        /* el cuerpo del redirect no importa */
      }
      target = next;
    }
    const type = res.headers.get('content-type') || '';
    const limit = Math.min(Math.max(Number(maxLength) || 20000, 500), MAX_FETCH_CHARS);
    const full = await res.text();
    const head = `${res.status} ${res.statusText || ''} · ${type || 'sin content-type'} · ${target.toString()}`;

    if (!isTextualType(type)) {
      return `${head}\n\n[contenido no textual (${type || 'desconocido'}); no se muestra el cuerpo. Usá raw sólo si sabés lo que hacés.]`;
    }
    if (!raw && isChallenge(res.status, res.headers, full)) {
      return `${head}\n\n[sitio con challenge de Cloudflare o página que exige JavaScript; fetch_url no puede leerlo. Probá un servidor MCP de navegador (Playwright).]`;
    }
    if (!raw && isHtmlType(type)) {
      const { title, body } = htmlToText(full);
      return formatBody(head, (title ? `# ${title}\n\n` : '') + body, limit);
    }
    return formatBody(head, full, limit);
  } catch (err) {
    if (err?.name === 'AbortError') return `Error: timeout (${FETCH_TIMEOUT_MS / 1000}s) al pedir ${target}.`;
    return `Error de red al pedir ${target}: ${err?.message ?? err}`;
  } finally {
    clearTimeout(timer);
  }
}

export async function readTool(root, { path: p, offset, limit } = {}, { outerRoot } = {}) {
  const abs = resolveReadable(root, p, outerRoot);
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

/** Lineas numeradas como las de `read`, con tope y aviso de truncado. */
function numberedLines(lines, limit) {
  const count = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Number(limit) : MAX_READ_LINES;
  const slice = lines.slice(0, count);
  const numbered = slice.map((line, i) => `${String(i + 1).padStart(5)}| ${line}`).join('\n');
  const truncado = count < lines.length ? `\n[... truncado en ${count} de ${lines.length} líneas]` : '';
  return numbered + truncado;
}

function formatDocx(rel, data, limit) {
  const { lines } = readDocx(data);
  const head = `${rel} (docx · ${lines.length} ${lines.length === 1 ? 'párrafo' : 'párrafos'})`;
  if (!lines.some((l) => l.trim())) return `${head}\n[el documento no tiene texto]`;
  return `${head}\n${numberedLines(lines, limit)}`;
}

function formatXlsx(rel, data, { sheet, limit }) {
  const { sheets } = readXlsx(data);
  if (!sheets.length) return `${rel} (xlsx · sin hojas)`;
  const lista = sheets.map((s, i) => `${i + 1}) ${s.name}`).join(', ');

  let target = sheets[0];
  if (sheet !== undefined && sheet !== null && String(sheet).trim() !== '') {
    const key = String(sheet).trim().toLowerCase();
    const n = Number(sheet);
    const found =
      sheets.find((s) => s.name.toLowerCase() === key) ??
      (Number.isInteger(n) && n >= 1 && n <= sheets.length ? sheets[n - 1] : null);
    if (!found) return `${rel} (xlsx · ${sheets.length} hojas)\nNo existe la hoja "${sheet}". Hojas: ${lista}`;
    target = found;
  }

  const rows = target.rows;
  const cols = rows.reduce((max, r) => Math.max(max, r.length), 0);
  const hojas = sheets.length > 1 ? ` · hojas: ${lista}` : '';
  const head =
    `${rel} (xlsx · hoja "${target.name}" · ${rows.length} ${rows.length === 1 ? 'fila' : 'filas'}` +
    ` × ${cols} ${cols === 1 ? 'columna' : 'columnas'}${hojas})`;
  if (!rows.length) return `${head}\n[la hoja está vacía]`;
  const lines = rows.map((r) => r.map((c) => String(c).replace(/\s*\n\s*/g, ' ')).join(' | ').replace(/\s+$/, ''));
  return `${head}\n${numberedLines(lines, limit)}`;
}

function formatPdf(rel, data, { page, limit }) {
  const { pages } = readPdf(data);
  const total = pages.length;
  let elegidas = pages;
  if (page !== undefined && page !== null && String(page).trim() !== '') {
    const n = Number(page);
    elegidas = pages.filter((p) => p.number === n);
    if (!elegidas.length) {
      return `${rel} (pdf · ${total} ${total === 1 ? 'página' : 'páginas'})\nNo existe la página ${page}.`;
    }
  }
  const head = `${rel} (pdf · ${total} ${total === 1 ? 'página' : 'páginas'})`;
  if (!elegidas.some((p) => p.text.trim())) {
    return `${head}\n[sin texto extraíble: puede ser un PDF escaneado (solo imagen) y haría falta OCR]`;
  }
  const lines = [];
  for (const p of elegidas) {
    lines.push(`--- página ${p.number} ---`);
    if (p.text.trim()) lines.push(...p.text.split('\n'));
    else lines.push('[sin texto en esta página]');
  }
  return `${head}\n${numberedLines(lines, limit)}`;
}

/**
 * Texto de un documento de oficina del workspace: `.docx`, `.xlsx` o `.pdf`.
 * Los tres se leen con Node puro (`core/src/office/`), sin dependencias.
 */
export async function readDocumentTool(root, { path: p, sheet, page, limit } = {}, { outerRoot } = {}) {
  const abs = resolveReadable(root, p, outerRoot);
  const rel = toRel(root, abs);
  const ext = path.extname(abs).toLowerCase();
  if (!DOCUMENT_EXTENSIONS.includes(ext)) {
    return `Error: read_document lee ${DOCUMENT_EXTENSIONS.join(', ')} (${rel} no es ninguno). Para texto plano usá read.`;
  }
  let data;
  try {
    data = await readFile(abs);
  } catch (err) {
    return `Error leyendo ${rel}: ${err.message}`;
  }
  try {
    if (ext === '.docx') return formatDocx(rel, data, limit);
    if (ext === '.xlsx') return formatXlsx(rel, data, { sheet, limit });
    return formatPdf(rel, data, { page, limit });
  } catch (err) {
    return `Error leyendo ${rel}: ${err.message}`;
  }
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

export async function listTool(root, { path: p } = {}, { outerRoot } = {}) {
  const abs = resolveReadable(root, p ?? '.', outerRoot);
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

export async function globTool(root, { pattern, path: p } = {}, { outerRoot } = {}) {
  if (!pattern) return 'Error: falta "pattern".';
  const base = resolveReadable(root, p ?? '.', outerRoot);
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

export async function grepTool(root, { pattern, include, path: p } = {}, { outerRoot } = {}) {
  if (!pattern) return 'Error: falta "pattern".';
  let re;
  try {
    re = new RegExp(pattern, 'i');
  } catch (err) {
    return `Error: regex inválida (${err.message}).`;
  }
  const base = resolveReadable(root, p ?? '.', outerRoot);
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

export function bashTool(root, { command, timeout } = {}, { signal } = {}) {
  return new Promise((resolve) => {
    if (!command || typeof command !== 'string') {
      resolve('Error: falta "command".');
      return;
    }
    if (signal?.aborted) {
      resolve('Comando cancelado por el usuario.');
      return;
    }
    const seconds = Math.min(Math.max(Number(timeout) || 30, 1), 300);
    let child;
    try {
      child = spawn(command, { cwd: root, shell: true, windowsHide: true, env: scrubEnv(process.env) });
    } catch (err) {
      resolve(`Error ejecutando el comando: ${err.message}`);
      return;
    }

    let output = '';
    let settled = false;
    let timer = null;
    const append = (chunk) => {
      const room = MAX_BASH_OUTPUT - output.length;
      if (room > 0) output += chunk.toString().slice(0, room);
    };

    const finish = (text) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(text);
    };
    const onAbort = () => {
      child.kill('SIGKILL');
      finish(`${output}\n[comando cancelado por el usuario]\n[exit -1]`);
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(`${output}\n[timeout tras ${seconds}s]\n[exit -1]`);
    }, seconds * 1000);

    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    child.on('error', (err) => finish(`Error ejecutando el comando: ${err.message}`));
    child.on('close', (code) => {
      const truncated = output.length >= MAX_BASH_OUTPUT ? '\n[output truncado]' : '';
      finish(`${output}${truncated}\n[exit ${code}]`);
    });
  });
}

function runGit(root, args) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn('git', args, { cwd: root, windowsHide: true, env: scrubEnv(process.env) });
    } catch (err) {
      resolve(`Error ejecutando git: ${err.message}`);
      return;
    }
    let output = '';
    let settled = false;
    const append = (chunk) => {
      const room = MAX_BASH_OUTPUT - output.length;
      if (room > 0) output += chunk.toString().slice(0, room);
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
  if (ref) {
    // Un "ref" que empieza con '-' no es un ref: git lo tomaria como opcion
    // (`--output=`, `--ext-diff`) y escribiria/ejecutaria cosas, siendo
    // `git_diff` una tool de solo lectura con permiso `allow`.
    const value = String(ref);
    if (value.startsWith('-')) return 'Error: "ref" inválido (no puede empezar con "-").';
    args.push(value);
  }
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

const MAX_SPEAK_TEXT = 1200;

/**
 * Pedido de audio: valida el texto y lo devuelve. La sintesis y la reproduccion
 * son del cliente (la consola lo reproduce y Telegram lo manda como nota de
 * voz), asi que aca solo se normaliza el pedido y se acota el largo.
 */
export function speakTool(_root, { texto, voice, rate, pitch } = {}) {
  const value = String(texto ?? '').replace(/\s+/g, ' ').trim();
  if (!value) return 'Error: falta "texto".';
  const recortado = value.length > MAX_SPEAK_TEXT ? `${value.slice(0, MAX_SPEAK_TEXT - 1).trimEnd()}…` : value;
  const opciones = [voice, rate, pitch].filter(Boolean).join(', ');
  return `Audio pedido${opciones ? ` (${opciones})` : ''}: "${recortado}". El cliente lo reproduce o lo envía como nota de voz.`;
}

function clampInt(value, fallback, min, max) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

/**
 * Pide abrir una URL en el panel de vista previa de la consola. La entrega es
 * del cliente (igual que `speak`): aca solo se valida la URL.
 */
export function previewUrlTool(_root, { url } = {}) {
  const parsed = checkPreviewUrl(url);
  if (parsed.error) return `Error: ${parsed.error}`;
  return `Vista previa pedida: ${parsed.url}. La consola la abre en el panel de vista previa.`;
}

const QUESTION_TYPES = new Set(['text', 'textarea', 'select', 'confirm']);

function normalizeQuestions(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id ?? '').trim();
    const label = String(item.label ?? '').trim();
    if (!id || !label) continue;
    let type = QUESTION_TYPES.has(item.type) ? item.type : 'text';
    const options = Array.isArray(item.options) ? item.options.map((o) => String(o)) : [];
    if (type === 'select' && !options.length) type = 'text';
    out.push({
      id,
      label,
      type,
      options,
      placeholder: String(item.placeholder ?? ''),
      required: item.required === true,
    });
    if (out.length >= 12) break;
  }
  return out;
}

function formatAnswer(value) {
  if (value === undefined || value === null || value === '') return '(sin respuesta)';
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'boolean') return value ? 'sí' : 'no';
  return String(value);
}

/**
 * Pregunta al usuario con un formulario interactivo. La entrega es del cliente
 * (como `speak`/`preview_url`): aca se normaliza el pedido y se espera la
 * respuesta via `onQuestion`. Sin canal interactivo, se le pide al modelo que
 * pregunte en el texto.
 */
export async function askUserTool(_root, args = {}, { onQuestion } = {}) {
  const questions = normalizeQuestions(args.questions);
  if (!questions.length) return 'Error: falta "questions" (una lista con id y label).';
  if (typeof onQuestion !== 'function') {
    return 'No hay formulario interactivo en este canal: hacé las preguntas en el texto de la respuesta.';
  }
  const result = await onQuestion({ title: String(args.title ?? '').trim(), questions });
  if (!result || result.ok === false || result.cancelled) return 'El usuario no respondió el formulario.';
  const answers = result.answers ?? {};
  const lines = questions.map((q) => `- ${q.label}: ${formatAnswer(answers[q.id])}`);
  return `Respuestas del usuario:\n${lines.join('\n')}`;
}

/**
 * Ofrece opciones como botones tappables. La entrega es del cliente (como
 * `speak`/`preview_url`): aca solo se valida; al tocar una, la consola manda la
 * opcion como mensaje del usuario.
 */
export function offerChoicesTool(_root, { question, options } = {}) {
  const prompt = String(question ?? '').trim();
  const items = Array.isArray(options) ? options.map((o) => String(o).trim()).filter(Boolean).slice(0, 6) : [];
  if (!prompt || !items.length) return 'Error: pasá "question" y "options" (2 a 6 opciones).';
  return `Opciones mostradas al usuario: ${items.join(' | ')}. Al tocar una, la consola la manda como su mensaje.`;
}

const PLAN_STATUSES = new Set(['pending', 'active', 'done']);

/**
 * Muestra un plan/checklist interactivo. Solo lectura: el cliente lo dibuja; el
 * modelo lo reemite para actualizar el estado de los pasos.
 */
export function showPlanTool(_root, { title, steps } = {}) {
  const clean = Array.isArray(steps)
    ? steps
        .filter((step) => step && typeof step === 'object' && String(step.text ?? '').trim())
        .slice(0, 20)
        .map((step) => ({
          text: String(step.text).trim(),
          status: PLAN_STATUSES.has(step.status) ? step.status : 'pending',
        }))
    : [];
  if (!clean.length) return 'Error: pasá "steps" (una lista con "text").';
  const marks = { done: '[x]', active: '[~]', pending: '[ ]' };
  const head = String(title ?? '').trim();
  const lines = clean.map((step) => `- ${marks[step.status]} ${step.text}`);
  return `Plan mostrado al usuario${head ? ` ("${head}")` : ''}:\n${lines.join('\n')}`;
}

const CHART_TYPES = new Set(['bar', 'line', 'pie']);
const MAX_CHART_LABELS = 24;
const MAX_CHART_SERIES = 6;

/**
 * Normaliza los datos de un grafico: labels y series alineados y numericos.
 * Devuelve null si no queda nada para dibujar.
 */
export function normalizeChartSpec({ title, type, labels, series, unit } = {}) {
  const clean = Array.isArray(labels) ? labels.map((l) => String(l ?? '').trim()).slice(0, MAX_CHART_LABELS) : [];
  const items = clean.map((l, idx) => l || `#${idx + 1}`);
  if (!items.length) return null;
  const n = items.length;
  const data = (Array.isArray(series) ? series : [])
    .filter((s) => s && typeof s === 'object' && Array.isArray(s.values))
    .slice(0, MAX_CHART_SERIES)
    .map((s, idx) => ({
      name: String(s.name ?? `Serie ${idx + 1}`).trim().slice(0, 40) || `Serie ${idx + 1}`,
      values: Array.from({ length: n }, (_, i) => {
        const v = Number(s.values[i]);
        return Number.isFinite(v) ? v : 0;
      }),
    }));
  if (!data.length) return null;
  return {
    type: CHART_TYPES.has(type) ? type : 'bar',
    title: String(title ?? '').trim().slice(0, 120),
    unit: String(unit ?? '').trim().slice(0, 20),
    labels: items,
    series: data,
  };
}

/**
 * Muestra un grafico de datos. Solo lectura: el cliente lo dibuja como SVG; el
 * modelo lo reemite para actualizar los datos.
 */
export function showChartTool(_root, args = {}) {
  const spec = normalizeChartSpec(args);
  if (!spec) return 'Error: pasá "labels" (categorías) y "series" (con "values" numéricos).';
  const head = `${spec.type === 'pie' ? 'Torta' : spec.type === 'line' ? 'Líneas' : 'Barras'}${
    spec.title ? ` ("${spec.title}")` : ''
  }`;
  const detail = spec.series.map((s) => `- ${s.name}: ${s.values.join(', ')}`).join('\n');
  return `Gráfico mostrado al usuario — ${head} · ${spec.labels.join(' | ')}${spec.unit ? ` (${spec.unit})` : ''}:\n${detail}`;
}

const IMAGE_SIZE = /^\d{2,4}x\d{2,4}$/;

/**
 * Genera una imagen a partir de un prompt. La generacion es del servidor (el
 * executor la pide via `onImage`, como `ask_user` espera su formulario): la
 * imagen se guarda en la casa y la consola la muestra inline.
 */
export async function generateImageTool(_root, { prompt, size, model } = {}, { onImage, signal } = {}) {
  const texto = String(prompt ?? '').replace(/\s+/g, ' ').trim();
  if (!texto) return 'Error: falta "prompt".';
  if (typeof onImage !== 'function') {
    return 'No hay generador de imágenes en este canal: describí la imagen en el texto de la respuesta.';
  }
  const opts = {
    prompt: texto.length > 2000 ? texto.slice(0, 2000).trimEnd() : texto,
    size: IMAGE_SIZE.test(String(size ?? '')) ? String(size) : undefined,
    model: String(model ?? '').trim() || undefined,
    signal,
  };
  let image;
  try {
    image = await onImage(opts);
  } catch (error) {
    return `Error generando la imagen: ${error?.message ?? error}`;
  }
  if (!image?.name) return 'Error generando la imagen: el proveedor no devolvió una imagen.';
  const dims = image.width && image.height ? `${image.width}x${image.height}` : '';
  return {
    content: `Imagen generada → capturas/${image.name} (${[dims, image.bytes ? `${Math.round(image.bytes / 1024)} KB` : '']
      .filter(Boolean)
      .join(', ')}): "${opts.prompt}"`,
    meta: { image: { name: image.name, width: image.width, height: image.height, prompt: opts.prompt } },
  };
}

/**
 * Captura de pantalla con el navegador headless del sistema. Sin `name` se
 * guarda en la casa (`screenshots/`) y se muestra en la tarjeta; con `name` se
 * guarda ademas en el workspace con ese nombre (el chat la muestra inline).
 * Devuelve un `meta.screenshot` para que la consola la muestre y Telegram la
 * mande como foto.
 */
export async function screenshotTool(root, { url, fullPage, width, height, name } = {}) {
  const parsed = await checkHttpUrlResolved(url);
  if (parsed.error) return `Error: ${parsed.error}`;
  const size = {
    width: clampInt(width, 1280, 320, 3840),
    height: clampInt(height, 720, 240, 2160),
  };

  let shot;
  try {
    shot = await captureScreenshot(parsed.url, { fullPage: Boolean(fullPage), ...size });
  } catch (error) {
    return `Error capturando ${parsed.url}: ${error?.message ?? error}`;
  }

  const bytes = Math.round(shot.buffer.length / 1024);
  const wanted = normalizeShotName(name);
  if (name && !wanted) return 'Error: "name" inválido (usá un nombre de archivo simple, ej. "captura-desktop.png").';

  if (wanted) {
    let rel;
    try {
      const abs = resolveInRoot(root, wanted);
      await mkdir(path.dirname(abs), { recursive: true });
      await writeFile(abs, shot.buffer);
      rel = toRel(root, abs);
    } catch (error) {
      return `Error guardando la captura: ${error?.message ?? error}`;
    }
    const errors = shot.consoleErrors ?? [];
    return {
      content: `Captura de ${parsed.url} → ${rel} (${size.width}x${size.height}, ${bytes} KB)${
        errors.length
          ? `\nErrores de consola al cargar (${errors.length}):\n${errors.slice(0, 10).map((e) => `- ${e.text}`).join('\n')}`
          : '\nSin errores de consola al cargar.'
      }`,
      meta: { screenshot: { name: wanted, path: rel, url: parsed.url, width: size.width, height: size.height } },
    };
  }

  let homeName;
  try {
    const dir = screenshotsDir();
    await mkdir(dir, { recursive: true });
    homeName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`;
    await writeFile(path.join(dir, homeName), shot.buffer);
  } catch (error) {
    return `Error guardando la captura: ${error?.message ?? error}`;
  }

  const errors = shot.consoleErrors ?? [];
  const head = `Captura de ${parsed.url} → capturas/${homeName} (${size.width}x${size.height}, ${bytes} KB)`;
  const detail = errors.length
    ? `Errores de consola al cargar (${errors.length}):\n${errors.slice(0, 10).map((e) => `- ${e.text}`).join('\n')}`
    : 'Sin errores de consola al cargar.';
  return {
    content: `${head}\n${detail}`,
    meta: { screenshot: { name: homeName, url: parsed.url, width: size.width, height: size.height } },
  };
}

/** Nombre de archivo simple para guardar en el workspace (siempre .png). */
function normalizeShotName(name) {
  const base = String(name ?? '')
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[^\w.-]/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  if (!base || base.length > 80) return null;
  return `${base}.png`;
}

/** Errores y mensajes de consola de una pagina (ejecutando su JS). */
export async function consoleTool(_root, { url, waitMs } = {}) {
  const parsed = await checkHttpUrlResolved(url);
  if (parsed.error) return `Error: ${parsed.error}`;

  let result;
  try {
    result = await readConsole(parsed.url, { waitMs: clampInt(waitMs, 1500, 0, 15000) });
  } catch (error) {
    return `Error leyendo la consola de ${parsed.url}: ${error?.message ?? error}`;
  }

  const { errors, messages } = result;
  const head = errors.length
    ? `Consola de ${parsed.url}: ${errors.length} error(es), ${messages.length} mensaje(s).`
    : `Consola de ${parsed.url}: sin errores (${messages.length} mensaje(s)).`;
  if (!messages.length) return head;
  const shown = messages.slice(0, 100).map((m) => `[${m.level}] ${m.text}`);
  return [head, ...shown].join('\n');
}

export const EXECUTORS = {
  read: readTool,
  read_document: readDocumentTool,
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
  speak: speakTool,
  preview_url: previewUrlTool,
  ask_user: askUserTool,
  offer_choices: offerChoicesTool,
  show_plan: showPlanTool,
  show_chart: showChartTool,
  generate_image: generateImageTool,
  screenshot: screenshotTool,
  console_errors: consoleTool,
};
