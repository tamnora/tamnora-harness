import fs from 'node:fs';
import path from 'node:path';

/**
 * realpath del segmento existente más profundo, más el resto del camino (que
 * todavía no existe): `a/b/c` con `a/b` real devuelve `<real(a/b)>/c`.
 */
export function realpathDeep(target) {
  let current = target;
  const rest = [];
  for (;;) {
    try {
      const real = fs.realpathSync(current);
      return rest.length ? path.join(real, ...rest.reverse()) : real;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return target;
      rest.push(path.basename(current));
      current = parent;
    }
  }
}

function escapes(base, target) {
  const rel = path.relative(base, target);
  return rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
}

/**
 * Resolve a user-supplied path against the workspace root, refusing to escape
 * it. Two guards: a lexical one (`..`, absolute paths outside the root, drive
 * changes) and a real one over `fs.realpath`, because a symlink inside the
 * workspace can point anywhere and the lexical check cannot see it.
 *
 * @param {string} root - absolute workspace root
 * @param {string} input - relative (or absolute-inside-root) path
 * @returns {string} absolute path inside the root
 */
export function resolveInRoot(root, input) {
  const base = path.resolve(root);
  const raw = String(input ?? '.').trim() || '.';
  const target = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(base, raw);

  if (escapes(base, target)) {
    throw new Error(`Ruta fuera del workspace: "${input}"`);
  }
  const realBase = realpathDeep(base);
  const realTarget = realpathDeep(target);
  if (escapes(realBase, realTarget)) {
    throw new Error(`Ruta fuera del workspace (symlink): "${input}"`);
  }
  return target;
}

/**
 * Como `resolveInRoot`, pero permite ademas lo que vive dentro de `outer` (la
 * carpeta que contiene al workspace y a sus proyectos vecinos). Es solo para
 * tools de lectura: el permiso se pregunta en el registry (`read_outer`) y sin
 * `outer` se comporta igual que `resolveInRoot`.
 *
 * @param {string} root - workspace root
 * @param {string} input - path pedido por el modelo
 * @param {string} [outer] - carpeta contenedora (vecinos), opcional
 */
export function resolveReadable(root, input, outer) {
  try {
    return resolveInRoot(root, input);
  } catch (error) {
    if (!outer) throw error;
    const base = path.resolve(root);
    const raw = String(input ?? '.').trim() || '.';
    const target = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(base, raw);
    const outerBase = path.resolve(outer);
    if (escapes(outerBase, target)) throw error;
    if (escapes(realpathDeep(outerBase), realpathDeep(target))) throw error;
    return target;
  }
}

/** Path relative to the root, using forward slashes, or '.' for the root. */
export function toRel(root, absolute) {
  const rel = path.relative(path.resolve(root), absolute);
  return rel ? rel.split(path.sep).join('/') : '.';
}
