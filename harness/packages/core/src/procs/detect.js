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

function findStaticRoot(dir) {
  if (existsSync(path.join(dir, 'index.html'))) return '.';
  if (existsSync(path.join(dir, 'public', 'index.html'))) return 'public';
  return null;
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

/** Devuelve chips `{ label, command, args, cwd }` para arrancar el proyecto. */
export function detectProcs(dir) {
  const chips = [];
  const pkg = readJson(path.join(dir, 'package.json'));
  if (pkg?.scripts && typeof pkg.scripts === 'object') {
    const pm = packageManager(dir);
    const names = SCRIPT_ORDER.filter((name) => pkg.scripts[name]);
    if (!names.length) {
      const first = Object.keys(pkg.scripts)[0];
      if (first) names.push(first);
    }
    for (const name of names) chips.push({ label: `${name} (${pm})`, command: pm, args: ['run', name], cwd: dir });
  }

  if (existsSync(path.join(dir, 'artisan'))) {
    chips.push({ label: 'artisan serve', command: 'php', args: ['artisan', 'serve'], cwd: dir });
  } else if (readJson(path.join(dir, 'composer.json'))?.scripts?.dev) {
    chips.push({ label: 'composer dev', command: 'composer', args: ['run', 'dev'], cwd: dir });
  }

  for (const rel of ['public/index.php', 'backend/public/index.php', 'index.php']) {
    if (!existsSync(path.join(dir, rel))) continue;
    const docroot = path.dirname(rel) === '.' ? '.' : path.dirname(rel);
    chips.push({ label: `php -S (${rel})`, command: 'php', args: ['-S', '127.0.0.1:8000', '-t', docroot], cwd: dir });
    break;
  }

  if (!chips.length) {
    const staticRoot = findStaticRoot(dir);
    if (staticRoot) {
      const target = staticRoot === '.' ? dir : path.join(dir, staticRoot);
      chips.push(staticServerChip(target));
    }
  }

  return chips;
}
