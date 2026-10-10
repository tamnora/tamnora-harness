// Memoria durable por proyecto: `<cwd>/.tamnora/memory/` con un `MEMORY.md`
// (índice) y un archivo por tema. La escribe el agente (tool `memory`) y el
// usuario la edita desde la consola. Es pura: solo toca el filesystem del cwd.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const MEMORY_DIR = '.tamnora/memory';
export const MEMORY_INDEX_NAME = 'MEMORY.md';
export const MAX_INDEX_BYTES = 25 * 1024;
export const MAX_INDEX_LINES = 200;
export const MAX_TOPIC_BYTES = 64 * 1024;

/** Carpeta de memoria del proyecto. */
export function memoryRoot(cwd = process.cwd()) {
  return path.join(cwd, '.tamnora', 'memory');
}

export function memoryIndexPath(cwd) {
  return path.join(memoryRoot(cwd), MEMORY_INDEX_NAME);
}

/** Slug de tema (a-z, 0-9, -). */
export function memorySlug(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/** Un nombre de archivo de tema válido (`.md`, no el índice). */
export function isMemoryTopic(name) {
  const slug = String(name ?? '');
  if (!/^[a-z0-9][a-z0-9_-]*\.md$/i.test(slug)) return false;
  return slug.toLowerCase() !== MEMORY_INDEX_NAME.toLowerCase();
}

function clampIndex(text) {
  const lines = String(text ?? '').split(/\r?\n/).slice(0, MAX_INDEX_LINES);
  let out = lines.join('\n');
  if (Buffer.byteLength(out, 'utf8') > MAX_INDEX_BYTES) out = out.slice(0, MAX_INDEX_BYTES);
  return out;
}

function firstLine(text) {
  return (
    String(text ?? '')
      .split(/\r?\n/)
      .map((l) => l.replace(/^#+\s*/, '').trim())
      .find((l) => l) ?? ''
  );
}

function headingOf(text) {
  const line = String(text ?? '')
    .split(/\r?\n/)
    .find((l) => /^#\s/.test(l));
  return line ? line.replace(/^#+\s*/, '').trim() : '';
}

/** Índice `MEMORY.md` (acotado). '' si no existe. */
export function readMemoryIndex(cwd) {
  try {
    return clampIndex(readFileSync(memoryIndexPath(cwd), 'utf8'));
  } catch {
    return '';
  }
}

/** Lista los temas (sin el índice). */
export function listMemoryTopics(cwd) {
  const root = memoryRoot(cwd);
  let entries = [];
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const topics = [];
  for (const entry of entries) {
    if (!entry.isFile() || !isMemoryTopic(entry.name)) continue;
    const file = path.join(root, entry.name);
    let bytes = 0;
    let mtime = 0;
    let title = entry.name.replace(/\.md$/i, '');
    let summary = '';
    try {
      const st = statSync(file);
      bytes = st.size;
      mtime = st.mtimeMs;
      const text = readFileSync(file, 'utf8');
      title = headingOf(text) || title;
      summary = firstLine(text.replace(/^#.*$/m, ''));
    } catch {
      /* ignore */
    }
    topics.push({ name: entry.name, title, summary, bytes, mtime });
  }
  return topics.sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

export function readMemoryTopic(cwd, name) {
  if (!isMemoryTopic(name)) return null;
  const file = path.join(memoryRoot(cwd), name);
  try {
    const raw = readFileSync(file, 'utf8');
    return {
      name,
      title: headingOf(raw) || name.replace(/\.md$/i, ''),
      body: raw.slice(0, MAX_TOPIC_BYTES),
      truncated: Buffer.byteLength(raw, 'utf8') > MAX_TOPIC_BYTES,
    };
  } catch {
    return null;
  }
}

async function writeIndexBody(cwd, lines) {
  const root = memoryRoot(cwd);
  await mkdir(root, { recursive: true });
  const body = ['# Memoria del proyecto', '', ...lines.filter(Boolean)].join('\n');
  await writeFile(memoryIndexPath(cwd), `${clampIndex(body)}\n`, 'utf8');
}

function indexLines(existing) {
  return String(existing ?? '')
    .split(/\r?\n/)
    .filter((l) => /^\s*[-*]\s/.test(l));
}

/** Fija (o agrega) la línea del tema en el índice. */
async function upsertIndexLine(cwd, { name, title, summary }) {
  const line = `- [${title}](${name})${summary ? ` — ${summary}` : ''}`;
  const existing = indexLines(readMemoryIndex(cwd)).filter((l) => !l.includes(`(${name})`));
  existing.push(line);
  await writeIndexBody(cwd, existing);
}

async function removeIndexLine(cwd, name) {
  const existing = indexLines(readMemoryIndex(cwd));
  const next = existing.filter((l) => !l.includes(`(${name})`));
  if (next.length !== existing.length) await writeIndexBody(cwd, next);
}

/** Escribe un tema (y su línea en el índice). Devuelve `{ name, title }`. */
export async function writeMemory(cwd, { topic, title, content } = {}) {
  const slug = memorySlug(topic ?? title);
  if (!slug) throw new Error('Tema de memoria inválido.');
  const name = `${slug}.md`;
  if (!isMemoryTopic(name)) throw new Error('Tema de memoria inválido.');
  const clean = String(content ?? '').trim();
  if (!clean) throw new Error('El contenido de la memoria está vacío.');
  const named = title ? String(title).trim() : slug;
  const hasHeading = /^#\s/.test(clean);
  const body = hasHeading ? clean : `# ${named}\n\n${clean}`;
  const root = memoryRoot(cwd);
  await mkdir(root, { recursive: true });
  await writeFile(path.join(root, name), `${body.slice(0, MAX_TOPIC_BYTES)}\n`, 'utf8');
  await upsertIndexLine(cwd, { name, title: named, summary: firstLine(clean) });
  return { name, title: named };
}

export async function deleteMemory(cwd, name) {
  if (!isMemoryTopic(name)) return false;
  await rm(path.join(memoryRoot(cwd), name), { force: true });
  await removeIndexLine(cwd, name);
  return true;
}

/** Guarda el índice completo (`MEMORY.md`), acotado. */
export async function writeIndex(cwd, content) {
  const root = memoryRoot(cwd);
  await mkdir(root, { recursive: true });
  await writeFile(memoryIndexPath(cwd), `${clampIndex(String(content ?? ''))}\n`, 'utf8');
}

/** Busca `query` (case-insensitive) en índice y temas. */
export function searchMemory(cwd, query) {
  const needle = String(query ?? '').trim().toLowerCase();
  if (!needle) return [];
  const results = [];
  const index = readMemoryIndex(cwd);
  if (index.toLowerCase().includes(needle)) {
    results.push({ name: MEMORY_INDEX_NAME, title: 'Índice', snippet: snippetAround(index, needle) });
  }
  for (const topic of listMemoryTopics(cwd)) {
    const read = readMemoryTopic(cwd, topic.name);
    if (!read) continue;
    if (read.body.toLowerCase().includes(needle)) {
      results.push({ name: topic.name, title: read.title, snippet: snippetAround(read.body, needle) });
    }
  }
  return results;
}

function snippetAround(text, needle, radius = 120) {
  const at = text.toLowerCase().indexOf(needle);
  if (at < 0) return text.slice(0, radius * 2);
  const start = Math.max(0, at - radius);
  return text.slice(start, at + needle.length + radius).replace(/\s+/g, ' ').trim();
}

/**
 * Bloque de system prompt con la memoria del proyecto (índice + temas), acotado.
 * '' si no hay nada.
 */
export function memoryPrompt(cwd) {
  const index = readMemoryIndex(cwd).trim();
  const topics = listMemoryTopics(cwd);
  if (!index && !topics.length) return '';
  const lines = [
    '## Memoria del proyecto',
    'Lo que ya sabés de este proyecto (de sesiones anteriores). Mantenela con la herramienta `memory`; no hace falta repetirla.',
  ];
  if (index) lines.push('', index);
  else if (topics.length) lines.push('', ...topics.map((t) => `- [${t.title}](${t.name})${t.summary ? ` — ${t.summary}` : ''}`));
  return lines.join('\n');
}
