import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fetchLatestVersion, compareVersions, packageRoot, readPackageVersion, readApp } from '../lib/core.js';
import { parse } from '../lib/util.js';
import { readRuntime, pidAlive, stopRunningServer, spawnDetached, portHint } from '../lib/daemon.js';

const PACKAGE = '@danieltmn/tamnora';
const IS_WIN = process.platform === 'win32';
const NPM = IS_WIN ? 'npm.cmd' : 'npm';
const OPTIONS = {
  yes: { type: 'boolean', short: 'y' },
  check: { type: 'boolean' },
  restart: { type: 'boolean' },
  'no-restart': { type: 'boolean' },
  tag: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
};

// Con `shell: true` (npm.cmd en Windows) Node concatena los args sin escapar
// (warning DEP0190): se manda un unico comando con args internos ya validados.
function npmSpawn(args, extra = {}) {
  const [cmd, cmdArgs] = IS_WIN ? [[NPM, ...args].join(' '), []] : [NPM, args];
  return spawnSync(cmd, cmdArgs, { windowsHide: true, shell: IS_WIN, timeout: 180000, ...extra });
}

function npm(args) {
  return npmSpawn(args, { encoding: 'utf8' });
}

/** Version del paquete instalado globalmente (la que resuelve `npm ls -g`). */
function installedVersion() {
  const out = npm(['ls', '-g', PACKAGE, '--json', '--depth=0']);
  try {
    const data = JSON.parse(out.stdout);
    return data?.dependencies?.[PACKAGE]?.version || '';
  } catch {
    return '';
  }
}

function globalRoot() {
  const out = npm(['root', '-g']);
  return out.status === 0 ? String(out.stdout || '').trim() : '';
}

const norm = (p) => path.resolve(String(p || '')).toLowerCase();

/**
 * Detiene el server gestionado (runtime.json) para que Windows libere los
 * archivos bloqueados; sin esto `npm i -g` falla o queda a medias.
 */
async function stopServerIfRunning() {
  const rt = readRuntime();
  if (!rt || !pidAlive(rt.pid)) return null;
  console.log(`Deteniendo el server (pid ${rt.pid}) para poder reemplazar los archivos...`);
  stopRunningServer();
  for (let i = 0; i < 25 && pidAlive(rt.pid); i++) await new Promise((r) => setTimeout(r, 200));
  return rt;
}

function restartServer(rt) {
  try {
    const bin = process.argv[1];
    const args = [bin, 'server', '--stream'];
    if (rt?.port) args.push('--port', String(rt.port));
    if (rt?.host) args.push('--host', rt.host);
    if (rt?.cwd) args.push('--dir', rt.cwd);
    const { child } = spawnDetached(args, { envFlag: 'TAMNORA_DETACHED' });
    console.log(`Server reiniciado en segundo plano (pid ${child.pid}).`);
  } catch (error) {
    console.error(`No pude reiniciar el server solo: ${error?.message ?? error}`);
    console.error('Reinicialo a mano: tamnora server --start');
  }
}

export async function updateCommand(argv) {
  const { values } = parse(argv, OPTIONS);
  if (values.help) {
    console.log(
      'Uso: tamnora update [--check] [--yes] [--no-restart] [--tag <tag>]\n\n' +
        'Busca una version nueva en npm y actualiza la instalacion global.\n' +
        'Detiene el server antes de instalar (en Windows libera los archivos) y lo reinicia al terminar.\n\n' +
        'Opciones:\n' +
        '  --check          Solo informar si hay una version nueva\n' +
        '  -y, --yes        Instalar sin pedir confirmacion\n' +
        '  --tag <tag>      Dist-tag o version a instalar (default: latest)\n' +
        '  --no-restart     No reiniciar el server despues de instalar\n' +
        '  --restart        Reiniciar el server aunque no estuviera corriendo'
    );
    return 0;
  }

  const tag = typeof values.tag === 'string' && values.tag ? values.tag : 'latest';
  if (!/^[\w.-]+$/.test(tag)) {
    console.error(`Tag invalido: ${tag}`);
    return 1;
  }
  const spec = `${PACKAGE}@${tag}`;
  const version = readPackageVersion();
  console.log(`Version actual: ${version}`);

  let latest = '';
  try {
    latest = await fetchLatestVersion({ pkg: PACKAGE, tag });
  } catch (error) {
    console.error(`No se pudo consultar npm (${tag}): ${error?.message ?? error}`);
    return 1;
  }
  console.log(`Disponible (${tag}): ${latest}`);
  if (compareVersions(latest, version) <= 0) {
    console.log('Ya estas en la ultima version.');
    return 0;
  }
  if (values.check) {
    console.log('Hay una version nueva. Corre: tamnora update --yes');
    return 0;
  }
  if (!values.yes) {
    console.log('');
    console.log('Para actualizar ahora:');
    console.log(`  tamnora update --yes        (o)  npm i -g ${spec}`);
    return 0;
  }

  const wasRunning = await stopServerIfRunning();
  if (!wasRunning) {
    // Un server no gestionado (ej. `pnpm serve` en primer plano) tambien
    // bloquea los archivos. Avisamos en vez de matar un proceso ajeno.
    const app = readApp();
    const hint = app?.port ? portHint(app.port) : '';
    if (hint) console.warn(`aviso: algo escucha en el puerto ${app.port} (${hint}); cerralo si la instalacion falla.`);
  }

  console.log(`Actualizando a ${spec}...`);
  const result = npmSpawn(['i', '-g', spec], { stdio: 'inherit' });
  if (result.status !== 0) {
    console.error(`La actualizacion fallo. Proba a mano: npm i -g ${spec}`);
    if (wasRunning) restartServer(wasRunning);
    return 1;
  }

  const installed = installedVersion() || readPackageVersion();
  console.log(`Listo. Instalado: v${installed} (pediste ${latest}).`);

  // Drift: npm instala en un prefix distinto al de la copia que esta corriendo.
  const runningRoot = packageRoot();
  const expectedRoot = globalRoot();
  const expectedPkg = expectedRoot ? path.join(expectedRoot, ...PACKAGE.split('/')) : '';
  if (runningRoot && expectedPkg && norm(runningRoot) !== norm(expectedPkg)) {
    console.warn('Ojo: la copia global quedo en un lugar distinto al de esta instalacion.');
    console.warn(`  instalada: ${expectedPkg}`);
    console.warn(`  en uso:    ${runningRoot}`);
    console.warn('  puede que el update no afecte la copia que corre; revisa cual resuelve "tamnora".');
  }
  if (installed && compareVersions(installed, latest) < 0) {
    console.warn('Ojo: la version instalada no coincide con la publicada. Cerra procesos que usen la carpeta y reintenta.');
  }

  if (values['no-restart']) {
    console.log('Reinicia el server cuando quieras: tamnora server --reload');
  } else if (wasRunning || values.restart) {
    restartServer(wasRunning || { port: readApp().port });
  } else {
    console.log('Reinicia el server: tamnora server --reload');
  }
  return 0;
}
