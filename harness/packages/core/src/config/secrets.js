// Secret indirection helpers. Values may reference environment variables as
// `env:VAR` so credentials never live in `tamnora.json` or in tool arguments.

import { getEnv } from '../env.js';

/**
 * Resolve a single value that may be an `env:VAR` reference.
 * @param {string} value
 * @param {Record<string,string>} [env]
 */
export function resolveApiKey(value, env = getEnv()) {
  if (typeof value === 'string' && value.startsWith('env:')) {
    return env[value.slice(4)] ?? '';
  }
  return value ?? '';
}

/**
 * Resolve the values of an env map, expanding `env:VAR` references.
 * String values only; anything else is stringified.
 * @param {Record<string, unknown>} map
 * @param {Record<string,string>} [env]
 */
export function resolveEnvMap(map = {}, env = getEnv()) {
  const result = {};
  for (const [key, value] of Object.entries(map ?? {})) {
    if (value == null) continue;
    result[key] = typeof value === 'string' ? resolveApiKey(value, env) : String(value);
  }
  return result;
}

/** True when at least one value in the map is an unresolved `env:VAR` reference. */
export function hasEnvRefs(map = {}) {
  return Object.values(map ?? {}).some((value) => typeof value === 'string' && value.startsWith('env:'));
}
