// Deteccion de como correr el proyecto en desarrollo (dev server) a partir de
// package.json, composer/artisan y entrypoints PHP.

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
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

const SCRIPT_ORDER = ['dev', 'start', 'serve', 'preview'];

const STATIC_SERVER = fileURLToPath(new URL('../../../../scripts/static-server.mjs', import.meta.url));
const STATIC_PORT = 8080;

/** Archivo por proyecto (relativo a su raiz) que define sus procesos de dev. */
export const PROCS_FILE = '.tamnora/procs.json';

function findStaticRoot(dir) {
  if (existsSync(path.join(dir, 'index.html'))) return '.';
  if (existsSync(path.join(dir, 'public', 'index.html'))) return 'public';
  return null;
}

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

/** Chip para servir `dir` como sitio estático con el servidor sin dependencias. */
export function staticServerChip(dir, { port = STATIC_PORT, label } = {}) {
  return {
    label: label ?? `sitio estático (${port})`,
    command: process.execPath,
    args: [STATIC_SERVER, dir, String(port)],
    cwd: dir,
    port,
  };
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Package manager por `packageManager` o por lockfile (default npm). */
export function packageManager(dir) {
  const pkg = readJson(path.join(dir, 'package.json'));
  if (pkg?.packageManager) return String(pkg.packageManager).split('@')[0];
  if (existsSync(path.join(dir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (existsSync(path.join(dir, 'yarn.lock'))) return 'yarn';
  if (existsSync(path.join(dir, 'bun.lockb')) || existsSync(path.join(dir, 'bun.lock'))) return 'bun';
  return 'npm';
}

/** Devuelve chips `{ label, command, args, cwd, source }` para arrancar el proyecto. */
export function detectProcs(dir) {
  const auto = [];
  const pkg = readJson(path.join(dir, 'package.json'));
  if (pkg?.scripts && typeof pkg.scripts === 'object') {
    const pm = packageManager(dir);
    const names = SCRIPT_ORDER.filter((name) => pkg.scripts[name]);
    if (!names.length) {
      const first = Object.keys(pkg.scripts)[0];
      if (first) names.push(first);
    }
    for (const name of names) auto.push({ label: `${name} (${pm})`, command: pm, args: ['run', name], cwd: dir });
  }

  if (existsSync(path.join(dir, 'artisan'))) {
    auto.push({ label: 'artisan serve', command: 'php', args: ['artisan', 'serve'], cwd: dir });
  } else if (readJson(path.join(dir, 'composer.json'))?.scripts?.dev) {
    auto.push({ label: 'composer dev', command: 'composer', args: ['run', 'dev'], cwd: dir });
  }

  for (const rel of ['public/index.php', 'backend/public/index.php', 'index.php']) {
    if (!existsSync(path.join(dir, rel))) continue;
    const docroot = path.dirname(rel) === '.' ? '.' : path.dirname(rel);
    auto.push({ label: `php -S (${rel})`, command: 'php', args: ['-S', '127.0.0.1:8000', '-t', docroot], cwd: dir });
    break;
  }

  if (!auto.length) {
    const staticRoot = findStaticRoot(dir);
    if (staticRoot) {
      const target = staticRoot === '.' ? dir : path.join(dir, staticRoot);
      auto.push(staticServerChip(target));
    }
  }

  const chips = [];
  const seen = new Set();
  const add = (chip) => {
    const key = `${chip.command}|${(chip.args ?? []).join(' ')}|${chip.cwd ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    chips.push(chip);
  };
  for (const chip of loadProjectProcs(dir)) add(chip);
  for (const chip of auto) add({ ...chip, source: 'auto' });
  return chips;
}
