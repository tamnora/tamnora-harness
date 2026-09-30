import path from 'node:path';

/**
 * Resolve a user-supplied path against the workspace root, refusing to escape
 * it. This is a lexical guard: `..`, absolute paths outside the root and
 * drive changes are rejected.
 *
 * @param {string} root - absolute workspace root
 * @param {string} input - relative (or absolute-inside-root) path
 * @returns {string} absolute path inside the root
 */
export function resolveInRoot(root, input) {
  const base = path.resolve(root);
  const raw = String(input ?? '.').trim() || '.';
  const target = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(base, raw);

  const rel = path.relative(base, target);
  const escapes = rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
  if (escapes) {
    throw new Error(`Ruta fuera del workspace: "${input}"`);
  }
  return target;
}

/** Path relative to the root, using forward slashes, or '.' for the root. */
export function toRel(root, absolute) {
  const rel = path.relative(path.resolve(root), absolute);
  return rel ? rel.split(path.sep).join('/') : '.';
}
