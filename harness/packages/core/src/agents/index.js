// Subagentes: definiciones en markdown con frontmatter (`<casa>/agents/<id>/AGENT.md`
// o `<cwd>/.tamnora/agents/<id>.md`). El agente principal los ve como un índice
// en el system prompt y delega en ellos con `task({ agent })`.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseFrontmatter, parseListValue } from '../frontmatter.js';

export const AGENT_FILE = 'AGENT.md';

/** Parse an AGENT.md: frontmatter `--- key: value ---` plus the body prompt. */
export function parseAgentMarkdown(text, fallbackId = '') {
  const { fields, body } = parseFrontmatter(text);
  return {
    id: fallbackId,
    name: fields.name || fallbackId,
    description: fields.description || '',
    model: fields.model || '',
    provider: fields.provider || '',
    mode: fields.mode || '',
    effort: fields.effort || fields.reasoning || fields.reasoning_effort || '',
    maxRounds: Number(fields.maxrounds || fields.max_rounds) || 0,
    background: ['true', '1', 'si', 'sí', 'yes'].includes(String(fields.background ?? '').trim().toLowerCase()),
    tools: fields.tools === undefined ? null : parseListValue(fields.tools),
    skills: fields.skills === undefined ? null : parseListValue(fields.skills),
    body,
  };
}

/** List agents under a root (missing root -> []). Directory form wins. */
export function loadAgents(root) {
  const agents = [];
  let entries = [];
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return agents;
  }
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    const file = entry.isDirectory() ? path.join(full, AGENT_FILE) : entry.name.toLowerCase().endsWith('.md') ? full : null;
    if (!file) continue;
    try {
      if (!statSync(file).isFile()) continue;
      const id = entry.isDirectory() ? entry.name : entry.name.replace(/\.md$/i, '');
      const parsed = parseAgentMarkdown(readFileSync(file, 'utf8'), id);
      agents.push({ ...parsed, id, path: file });
    } catch {
      // ignore unreadable agents
    }
  }
  return agents.sort((a, b) => a.id.localeCompare(b.id, 'es'));
}

/** Merge several roots; later roots win on id collisions (workspace over casa). */
export function mergeAgents(rootLists = []) {
  const byId = new Map();
  for (const list of rootLists) for (const agent of list) byId.set(agent.id, agent);
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id, 'es'));
}

/**
 * Índice compacto para el system prompt: qué subagentes hay y cómo delegar.
 * Sin agentes devuelve '' (no ensucia el contexto).
 */
export function buildAgentsIndex(agents = []) {
  if (!agents.length) return '';
  const lines = [
    'Tenés subagentes disponibles. Para delegarles una subtarea, usá `task({ agent: "<id>", prompt: "..." })` con una instrucción autocontenida:',
  ];
  for (const agent of agents) {
    const title = agent.name || agent.id;
    const desc = String(agent.description || '').replace(/\s+/g, ' ').trim();
    lines.push(`- ${agent.id}: ${title}${desc ? ` — ${desc}` : ''}`);
  }
  return lines.join('\n');
}

/** Ficha del subagente para su propio system prompt. */
export function buildSubagentPrompt(agent, { basePrompt = '' } = {}) {
  const parts = [];
  if (basePrompt) parts.push(basePrompt);
  parts.push(
    [
      `Sos el subagente "${agent.name || agent.id}" de Tamnora.`,
      agent.description ? `Rol: ${agent.description}` : '',
      'Ejecutá de forma autónoma la tarea encomendada con las herramientas disponibles y devolvé un resumen conciso y concreto de lo que encontraste o hiciste (archivos, hallazgos, decisiones). No pidas confirmaciones: si algo no es posible, explicalo en el resumen.',
      agent.body ? `\nInstrucciones del subagente:\n${agent.body}` : '',
    ]
      .filter(Boolean)
      .join('\n')
  );
  return parts.join('\n\n---\n\n');
}

/** Escribe el AGENT.md de un subagente (con guarda de traversal en el id). */
export async function writeAgentFile(dir, agent) {
  const id = String(agent.id ?? '').trim();
  if (!id || !/^[a-z0-9][a-z0-9_-]{0,39}$/i.test(id)) throw new Error('Id de subagente inválido.');
  const lines = ['---', `name: ${agent.name || id}`];
  if (agent.description) lines.push(`description: ${agent.description}`);
  if (agent.model) lines.push(`model: ${agent.model}`);
  if (agent.provider) lines.push(`provider: ${agent.provider}`);
  if (agent.mode) lines.push(`mode: ${agent.mode}`);
  if (agent.effort) lines.push(`effort: ${agent.effort}`);
  if (agent.maxRounds > 0) lines.push(`maxRounds: ${Math.round(agent.maxRounds)}`);
  if (agent.background) lines.push('background: true');
  if (Array.isArray(agent.tools)) lines.push(`tools: ${agent.tools.join(', ')}`);
  if (Array.isArray(agent.skills)) lines.push(`skills: ${agent.skills.join(', ')}`);
  lines.push('---', '', String(agent.body ?? '').trim(), '');
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, AGENT_FILE), lines.join('\n'), 'utf8');
  return path.join(dir, AGENT_FILE);
}
