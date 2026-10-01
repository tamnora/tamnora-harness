import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parse } from '../lib/util.js';

const PACKAGE = '@danieltmn/tamnora';
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const OPTIONS = { yes: { type: 'boolean', short: 'y' }, check: { type: 'boolean' }, tag: { type: 'string' }, help: { type: 'boolean', short: 'h' } };

function currentVersion() {
  try {
    const pkg = JSON.parse(
      readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../../package.json'), 'utf8')
    );
    return pkg.version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function npm(args) {
  return spawnSync(NPM, args, { encoding: 'utf8', windowsHide: true });
}

export async function updateCommand(argv) {
  const { values } = parse(argv, OPTIONS);
  if (values.help) {
    console.log('Uso: tamnora update [--check] [--yes]\n\nBusca una version nueva en npm y actualiza la instalacion global.');
    return 0;
  }

  const tag = typeof values.tag === 'string' && values.tag ? values.tag : 'latest';
  const spec = `${PACKAGE}@${tag}`;
  const version = currentVersion();
  console.log(`Version actual: ${version}`);

  const view = npm(['view', spec, 'version', '--json']);
  let latest = '';
  try {
    latest = String(JSON.parse(view.stdout)).trim();
  } catch {
    latest = String(view.stdout || '').trim().replace(/"/g, '');
  }
  if (view.status !== 0 || !/^\d+\.\d+\.\d+/.test(latest)) {
    console.error(`No se pudo consultar npm (${tag}): ${(view.stderr || '').trim() || 'revisa tu conexion'}`);
    return 1;
  }
  console.log(`Disponible (${tag}): ${latest}`);
  if (latest === version) {
    console.log('Ya estas en la ultima version.');
    return 0;
  }
  if (values.check) {
    console.log(`Hay una version nueva. Corre: tamnora update --yes`);
    return 0;
  }
  if (!values.yes) {
    console.log('');
    console.log('Para actualizar ahora:');
    console.log(`  tamnora update --yes        (o)  npm i -g ${spec}`);
    return 0;
  }

  console.log(`Actualizando a ${spec}...`);
  const result = spawnSync(NPM, ['i', '-g', spec], {
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.status !== 0) {
    console.error(`La actualizacion fallo. Proba a mano: npm i -g ${spec}`);
    return 1;
  }
  console.log('Listo. Reinicia el server: tamnora server --reload');
  return 0;
}
