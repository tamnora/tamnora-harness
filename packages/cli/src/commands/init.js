import { writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_CONFIG } from '../lib/core.js';
import { parse } from '../lib/util.js';
import { color } from '../ui/color.js';

const OPTIONS = {
  dir: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
};

export async function initCommand(argv) {
  const { values } = parse(argv, OPTIONS);
  if (values.help) {
    console.log('Uso: tamnora init [--dir <path>]');
    return 0;
  }

  const cwd = values.dir ? path.resolve(values.dir) : process.cwd();
  const file = path.join(cwd, 'tamnora.json');
  try {
    await access(file);
    console.log(color.yellow(`Ya existe ${file}`));
    return 0;
  } catch {
    // create it
  }
  await writeFile(file, `${JSON.stringify(DEFAULT_CONFIG, null, 2)}\n`, 'utf8');
  console.log(color.green(`Creado ${file}`));
  return 0;
}
