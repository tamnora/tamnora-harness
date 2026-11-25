// Sugerencias para `/procs-init`: mira los package.json del proyecto y propone
// los dev servers que encuentra, para que el usuario confirme en el formulario
// en vez de escribir el JSON a mano. Nunca escribe nada: solo propone.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

/** Puerto tipico por framework (heuristica, el usuario lo puede cambiar). */
const PORT_BY_FRAMEWORK = {
  vite: 5173,
  next: 3000,
  nuxt: 3000,
  '@angular/cli': 4200,
  'react-scripts': 3000,
  astro: 4321,
  gatsby: 8000,
  webpack: 8080,
  tsx: 3000,
  nodemon: 3000,
  tsnode: 3000,
};

const MAX_DIRS = 40;

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function safeDirChildren(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules')
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

/**
 * Carpetas candidatas: la raiz, sus hijos y los hijos de `apps/` y `packages/`
 * (monorepos). Acotado para no recorrer un repo entero.
 */
export function candidateDirs(root) {
  const resolved = path.resolve(root);
  const dirs = [resolved];
  const children = safeDirChildren(resolved);
  for (const name of children) dirs.push(path.join(resolved, name));
  for (const group of ['apps', 'packages', 'services']) {
    if (!children.includes(group)) continue;
    for (const name of safeDirChildren(path.join(resolved, group))) {
      dirs.push(path.join(resolved, group, name));
    }
  }
  return dirs.slice(0, MAX_DIRS);
}

/** Framework del dev server segun las dependencias del paquete. */
export function frameworkOf(pkg) {
  const deps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) };
  for (const name of ['vite', 'next', 'nuxt', '@angular/cli', 'react-scripts', 'astro', 'gatsby', 'webpack']) {
    if (deps[name]) return name;
  }
  if (deps.tsx || deps['ts-node'] || deps.nodemon) return 'tsx';
  return '';
}

/** Comando sugerido: el gestor lo elige la presencia del lockfile. */
function commandFor(root) {
  if (existsSync(path.join(root, 'pnpm-lock.yaml'))) return { command: 'pnpm', manager: 'pnpm' };
  if (existsSync(path.join(root, 'yarn.lock'))) return { command: 'yarn', manager: 'yarn' };
  if (existsSync(path.join(root, 'bun.lockb'))) return { command: 'bun', manager: 'bun' };
  return { command: 'npm', manager: 'npm' };
}

/**
 * Dev servers detectados a partir de los `package.json`. Devuelve entradas con
 * la forma de `.tamnora/procs.json` mas `reason`, para que la UI explique de
 * donde salio cada sugerencia.
 */
export function detectProcCandidates(root) {
  const resolved = path.resolve(root);
  const { manager } = commandFor(resolved);
  const found = [];
  const seenDirs = new Set();

  for (const dir of candidateDirs(resolved)) {
    const file = path.join(dir, 'package.json');
    if (!existsSync(file)) continue;
    const pkg = readJson(file);
    const scripts = pkg?.scripts;
    if (!scripts || typeof scripts !== 'object') continue;
    const script = scripts.dev ? 'dev' : scripts.start ? 'start' : '';
    if (!script) continue;
    const rel = path.relative(resolved, dir).split(path.sep).join('/');
    if (seenDirs.has(rel)) continue;
    seenDirs.add(rel);

    const framework = frameworkOf(pkg);
    const name = String(pkg.name ?? '').replace(/^@[^/]+\//, '') || path.basename(dir) || 'app';
    found.push({
      label: name.slice(0, 40),
      dir: rel || '.',
      command: manager,
      args: [script],
      port: PORT_BY_FRAMEWORK[framework] ?? 3000,
      reason: `${rel || '.'} · ${manager} ${script}${framework ? ` · ${framework}` : ''}`,
    });
  }
  return found;
}
