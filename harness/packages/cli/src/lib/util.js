import { parseArgs } from 'node:util';

/**
 * Parse CLI arguments. Unknown flags are tolerated (strict: false).
 * @param {string[]} argv
 * @param {Record<string, import('node:util').ParseArgsOptionDescriptor>} options
 */
export function parse(argv, options) {
  const { values, positionals } = parseArgs({
    args: argv,
    options,
    allowPositionals: true,
    strict: false,
  });
  return { values, positionals };
}

/** Re-exportados desde el core: la base es global (casa de Tamnora). */
export { STATE_DIR, databasePath } from '../../../core/src/index.js';

export function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export { ensureUtf8Console } from '../../../core/src/index.js';
