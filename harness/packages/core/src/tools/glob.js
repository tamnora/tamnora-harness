import { readdir } from 'node:fs/promises';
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
