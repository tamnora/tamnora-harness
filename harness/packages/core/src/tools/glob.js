import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
export const DEFAULT_IGNORES = new Set([
  'node_modules',
  '.git',
  '.tamnora',
  'dist',
  'build',
  '.cache',
  '.next',
  '.venv',
  'venv',
]);

/**
 * Convert a glob pattern to a RegExp. Supports `**`, `*`, `?` and escapes
 * regex metacharacters. `/` is the separator in patterns.
 */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        re += '.*';
        i++;
        if (glob[i + 1] === '/') i++;
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else if ('+.^$(){}|[]\\'.includes(c)) {
      re += `\\${c}`;
    } else {
      re += c;
    }
  }
  return new RegExp(`^${re}$`);
}

/**
 * Recursively yield file paths under `root`, skipping common heavy dirs.
 * @param {string} root
 * @param {{ignores?: Set<string>}} [opts]
 */
export async function* walkFiles(root, { ignores = DEFAULT_IGNORES } = {}) {
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!ignores.has(entry.name)) stack.push(full);
      } else if (entry.isFile()) {
        yield full;
      }
    }
  }
}

function hasGlob(pattern) {
  return /[*?]/.test(pattern);
}

function fixedPrefix(pattern) {
  if (!hasGlob(pattern)) return pattern;
  const at = pattern.search(/[*?]/);
  const slash = pattern.slice(0, at).lastIndexOf('/');
  return slash >= 0 ? pattern.slice(0, slash) : '';
}

async function matchPattern(root, pattern) {
  if (!hasGlob(pattern)) {
    try {
      return (await stat(path.join(root, pattern))).isFile() ? [pattern] : [];
    } catch {
      return [];
    }
  }
  const prefix = fixedPrefix(pattern);
  const base = prefix ? path.join(root, prefix) : root;
  const files = [];
  const walk = async (dir, depth) => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < 6) await walk(full, depth + 1);
      } else if (entry.isFile()) {
        files.push(path.relative(root, full).replace(/\\/g, '/'));
      }
    }
  };
  await walk(base, 0);
  const re = globToRegExp(pattern);
  return files.filter((rel) => re.test(rel));
}

/**
 * Resuelve una lista de patrones glob a archivos (relativos a `root`). A
 * diferencia de `walkFiles`, entra en `.tamnora` (los patrones suelen apuntar
 * ahi): solo saltea `.git` y `node_modules`.
 */
export async function globFiles(root, patterns = []) {
  const seen = new Set();
  const out = [];
  for (const pattern of patterns) {
    const rel = String(pattern).replace(/\\/g, '/');
    for (const file of await matchPattern(root, rel)) {
      if (seen.has(file)) continue;
      seen.add(file);
      out.push(file);
    }
  }
  return out;
}
