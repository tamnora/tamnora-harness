import { parseArgs } from 'node:util';
import path from 'node:path';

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

/** Directory name for harness state. */
export const STATE_DIR = '.tamnora';

/** Absolute path to the SQLite database for a given project directory. */
export function databasePath(cwd) {
  return process.env.TAMNORA_DB || path.join(cwd, STATE_DIR, 'tamnora.db');
}

export function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}
