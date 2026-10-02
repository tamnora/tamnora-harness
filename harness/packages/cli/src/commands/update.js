import { spawnSync } from 'node:child_process';
import { readPackageVersion } from '../lib/core.js';
import { parse } from '../lib/util.js';

const PACKAGE = '@danieltmn/tamnora';
const IS_WIN = process.platform === 'win32';
const NPM = IS_WIN ? 'npm.cmd' : 'npm';
const OPTIONS = { yes: { type: 'boolean', short: 'y' }, check: { type: 'boolean' }, tag: { type: 'string' }, help: { type: 'boolean', short: 'h' } };

function npm(args) {
  return spawnSync(NPM, args, { encoding: 'utf8', windowsHide: true, shell: IS_WIN });
}

function installedVersion() {
  const out = npm(['ls', '-g', PACKAGE, '--json', '--depth=0']);
  try {
    const data = JSON.parse(out.stdout);
    return data?.dependencies?.[PACKAGE]?.version || '';
  } catch {
    return '';
  }
}

export async function updateCommand(argv) {
  const { values } = parse(argv, OPTIONS);
  if (values.help) {
    console.log('Uso: tamnora update [--check] [--yes]\n\nBusca una version nueva en npm y actualiza la instalacion global.');
    return 0;
  }

  const tag = typeof values.tag === 'string' && values.tag ? values.tag : 'latest';
  const spec = `${PACKAGE}@${tag}`;
  const version = readPackageVersion();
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
    shell: IS_WIN,
  });
  if (result.status !== 0) {
    console.error(`La actualizacion fallo. Proba a mano: npm i -g ${spec}`);
    return 1;
  }
  const installed = installedVersion() || readPackageVersion();
  console.log(`Listo. Instalado: v${installed} (pediste ${latest}).`);
  if (installed && installed !== latest) {
    console.log('Ojo: la version instalada no coincide con la publicada. Cerra procesos que usen la carpeta y reintenta.');
  }
  console.log('Reinicia el server: tamnora server --reload');
  return 0;
}
