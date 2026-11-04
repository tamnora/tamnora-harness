// Procesos de desarrollo declarados por el proyecto en `.tamnora/procs.json`.
// No se autodetecta nada: el usuario declara como arrancar cada servidor.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const DEFAULT_PROCESS_ALLOW = [
  'npm',
  'node',
  'npx',
  'pnpm',
  'yarn',
  'bun',
  'bunx',
  'php',
  'python',
  'python3',
  'composer',
];

/** Archivo por proyecto (relativo a su raiz) que define sus procesos de dev. */
export const PROCS_FILE = '.tamnora/procs.json';

/** True si `target` es `root` o vive dentro de el (sin salirse por `..`). */
function isInside(root, target) {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Procesos definidos a mano por el proyecto en `<root>/.tamnora/procs.json`.
 * Formato: `{ "processes": [{ label?, dir?, command, args?, port? }] }` o un array
 * directo. `dir` es relativo a la raiz y debe quedar dentro de ella. Cada chip
 * sigue pasando por la whitelist (`processes.allow`) al arrancar.
 */
export function loadProjectProcs(root) {
  const file = path.join(root, PROCS_FILE);
  if (!existsSync(file)) return [];
  const raw = readJson(file);
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.processes) ? raw.processes : [];
  const chips = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const command = String(entry.command ?? '').trim();
    if (!command) continue;
    const rel = String(entry.dir ?? '').trim().replace(/^[/\\]+/, '');
    const cwd = path.resolve(root, rel || '.');
    if (!isInside(root, cwd) || !existsSync(cwd)) continue;
    const port = entry.port ? Number(entry.port) : undefined;
    chips.push({
      label: String(entry.label ?? command).trim() || command,
      command,
      args: Array.isArray(entry.args) ? entry.args.map(String) : [],
      cwd,
      port: Number.isInteger(port) && port > 0 ? port : undefined,
      source: 'project',
    });
  }
  return chips;
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}
