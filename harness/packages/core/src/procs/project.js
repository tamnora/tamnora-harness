// Procesos de desarrollo declarados por el proyecto en `.tamnora/procs.json`.
// No se autodetecta nada: el usuario declara como arrancar cada servidor.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

const MAX_PROCESSES = 20;

/** Valida una entrada de `procs.json` y la normaliza (o lanza con el motivo). */
function normalizeProcsEntry(root, entry, index) {
  const where = `Proceso #${index + 1}`;
  if (!entry || typeof entry !== 'object') throw new Error(`${where}: tiene que ser un objeto.`);
  const command = String(entry.command ?? '').trim();
  if (!command) throw new Error(`${where}: falta "command".`);
  if (/[\0\r\n]/.test(command)) throw new Error(`${where}: "command" tiene caracteres inválidos.`);

  const label = String(entry.label ?? command).trim() || command;
  if (label.length > 60) throw new Error(`${where}: "label" supera los 60 caracteres.`);

  const rel = String(entry.dir ?? '').trim().replace(/^[/\\]+/, '');
  const cwd = path.resolve(root, rel || '.');
  if (!isInside(root, cwd)) throw new Error(`${where}: "dir" queda fuera del proyecto.`);
  if (!existsSync(cwd)) throw new Error(`${where}: la carpeta "${rel || '.'}" no existe.`);

  const rawArgs = entry.args ?? [];
  if (!Array.isArray(rawArgs)) throw new Error(`${where}: "args" tiene que ser una lista.`);
  if (rawArgs.length > 32) throw new Error(`${where}: demasiados argumentos (máximo 32).`);
  const args = rawArgs.map((arg) => {
    const value = String(arg);
    if (value.length > 1000) throw new Error(`${where}: un argumento supera los 1000 caracteres.`);
    if (/[\0\r\n]/.test(value)) throw new Error(`${where}: argumento inválido.`);
    return value;
  });

  let port;
  if (entry.port !== undefined && entry.port !== null && entry.port !== '') {
    const value = Number(entry.port);
    if (!Number.isInteger(value) || value < 1 || value > 65535) {
      throw new Error(`${where}: "port" tiene que ser un número entre 1 y 65535.`);
    }
    port = value;
  }

  return { label, dir: rel || '.', command, args, ...(port ? { port } : {}) };
}

/**
 * Escribe `<root>/.tamnora/procs.json` validando cada entrada. Es lo que usa
 * `/procs-init` para que el usuario no tenga que editar el JSON a mano.
 * Devuelve la lista normalizada que quedo guardada.
 */
export function saveProjectProcs(root, list) {
  const resolved = path.resolve(root);
  if (!Array.isArray(list)) throw new Error('"processes" tiene que ser una lista.');
  if (list.length > MAX_PROCESSES) throw new Error(`Demasiados procesos (máximo ${MAX_PROCESSES}).`);
  const processes = list.map((entry, index) => normalizeProcsEntry(resolved, entry, index));
  const file = path.join(resolved, PROCS_FILE);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ processes }, null, 2) + '\n');
  return processes;
}
