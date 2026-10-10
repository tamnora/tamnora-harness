// Skills: instrucciones especializadas en `<raiz>/<slug>/SKILL.md` con
// frontmatter simple (name, description, when). Se inyectan al system prompt
// las que esten habilitadas.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Parse a SKILL.md: frontmatter `--- key: value ---` plus body. */
export function parseSkillMarkdown(text, fallbackId = '') {
  const source = String(text ?? '');
  let name = fallbackId;
  let description = '';
  let when = '';
  let body = source.trim();
  const match = source.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$/);
  if (match) {
    body = match[2].trim();
    for (const line of match[1].split(/\r?\n/)) {
      const kv = line.match(/^([A-Za-z][\w-]*)\s*:\s*(.*)$/);
      if (!kv) continue;
      const key = kv[1].toLowerCase();
      const value = kv[2].trim().replace(/^["']|["']$/g, '');
      if (key === 'name') name = value;
      else if (key === 'description') description = value;
      else if (key === 'when' || key === 'when_to_use') when = value;
    }
  }
  return { name: name || fallbackId, description, when, body };
}

/** List the skills under a root (`<root>/<slug>/SKILL.md`). Missing root -> []. */
export function loadSkills(root) {
  const skills = [];
  let entries = [];
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return skills;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(root, entry.name);
    const file = path.join(dir, 'SKILL.md');
    try {
      if (!statSync(file).isFile()) continue;
      const parsed = parseSkillMarkdown(readFileSync(file, 'utf8'), entry.name);
      skills.push({ id: entry.name, dir, path: file, ...parsed });
    } catch {
      // ignore unreadable skills
    }
  }
  return skills.sort((a, b) => a.id.localeCompare(b.id, 'es'));
}

/** Merge several roots; later roots win on id collisions (workspace over casa). */
export function mergeSkills(rootLists = []) {
  const byId = new Map();
  for (const list of rootLists) for (const skill of list) byId.set(skill.id, skill);
  return [...byId.values()];
}

/** Escribe los archivos de una skill en `dir` (con guarda de traversal). */
export async function writeSkillFiles(dir, files = []) {
  const root = path.resolve(dir);
  for (const file of files) {
    const rel = String(file.path ?? '')
      .replace(/\\/g, '/')
      .replace(/^\/+/, '');
    if (!rel) continue;
    const target = path.resolve(root, rel);
    if (target !== root && !target.startsWith(root + path.sep)) {
      throw new Error(`Ruta de skill inválida: ${file.path}`);
    }
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, String(file.contents ?? ''), 'utf8');
  }
}

const INDEX_WHEN_CHARS = 220;

/**
 * Índice compacto (name + when/description, sin body) para *progressive
 * disclosure*: el modelo ve qué skills hay y carga el body on-demand con la
 * herramienta `skill`. Mucho más barato en tokens que inyectar todos los bodies.
 */
export function buildSkillsIndex(skills = []) {
  if (!skills.length) return '';
  const lines = [
    'Tenés skills disponibles (instrucciones especializadas). Cuando una aplique a la tarea, cargá su contenido con la herramienta `skill({ name })`:',
  ];
  for (const skill of skills) {
    const title = skill.name || skill.id;
    const when = String(skill.when || skill.description || '').replace(/\s+/g, ' ').trim();
    const hint = when.length > INDEX_WHEN_CHARS ? `${when.slice(0, INDEX_WHEN_CHARS)}…` : when;
    lines.push(`- ${skill.id}: ${title}${hint ? ` — ${hint}` : ''}`);
  }
  return lines.join('\n');
}

/** Text block appended to the system prompt with the enabled skills. */
export function buildSkillsPrompt(skills = []) {
  if (!skills.length) return '';
  const parts = ['Tenés acceso a estas skills (instrucciones especializadas). Aplicá la que corresponda a la tarea:'];
  for (const skill of skills) {
    const title = skill.name || skill.id;
    const desc = skill.description ? `${skill.description}\n` : '';
    parts.push(`\n## ${title}\n${desc}${skill.body}`.trimEnd());
  }
  return parts.join('\n');
}
