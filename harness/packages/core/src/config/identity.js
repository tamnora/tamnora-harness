import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/**
 * Identidad local (v1: un solo usuario). La contrasena se guarda como hash
 * scrypt con salt; `pv` (password version) invalida las sesiones al cambiarla.
 */

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const keylen = 64;
  const hash = scryptSync(String(password), salt, keylen).toString('hex');
  return { algo: 'scrypt', salt, hash, keylen };
}

export function verifyPassword(password, stored) {
  if (!stored || stored.algo !== 'scrypt' || !stored.salt || !stored.hash) return false;
  const keylen = parseInt(stored.keylen, 10) || 64;
  let calc;
  try {
    calc = scryptSync(String(password), stored.salt, keylen);
  } catch {
    return false;
  }
  const expected = Buffer.from(stored.hash, 'hex');
  if (calc.length !== expected.length) return false;
  return timingSafeEqual(calc, expected);
}

export function userValidName(name) {
  return typeof name === 'string' && /^[A-Za-z0-9._-]{1,32}$/.test(name);
}

export function makeUser(name, password, prev = null) {
  return {
    name: String(name),
    password: hashPassword(password),
    pv: (parseInt(prev?.pv, 10) || 0) + 1,
    created: prev?.created || new Date().toISOString(),
    updated: new Date().toISOString(),
  };
}
