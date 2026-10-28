#!/usr/bin/env node
// Auto-actualizacion disparada desde el server (POST /api/update).
//
// Corre detached: espera a que el server viejo muera (en Windows eso libera los
// archivos que npm necesita reemplazar), instala la ultima version y vuelve a
// levantar el server con el codigo nuevo. Todo se loguea en el log del server
// para poder diagnosticar desde Ajustes o `tamnora server --logs`.

import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const PACKAGE = '@danieltmn/tamnora';
const IS_WIN = process.platform === 'win32';
const NPM = IS_WIN ? 'npm.cmd' : 'npm';

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : '';
}

const pid = Number(arg('pid')) || 0;
const port = arg('port');
const host = arg('host');
const cwd = arg('cwd');
const target = arg('target') || 'latest';
const home = arg('home') || process.env.TAMNORA_HOME || '';

function defaultHome() {
  if (process.env.APPDATA) return path.join(process.env.APPDATA, 'tamnora');
  if (process.platform === 'darwin') {
    return path.join(process.env.HOME || '', 'Library', 'Application Support', 'tamnora');
  }
  return path.join(process.env.HOME || process.env.USERPROFILE || '', '.config', 'tamnora');
}

function log(line) {
  const text = `[${new Date().toISOString()}] self-update: ${line}`;
  try {
    appendFileSync(path.join(home || defaultHome(), 'logs', 'server.log'), `${text}\n`);
  } catch {
    /* sin log seguimos: la instalacion es lo importante */
  }
  try {
    process.stdout.write(`${text}\n`);
  } catch {
    /* stdout cerrado */
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function alive(p) {
  if (!p) return false;
  try {
    process.kill(p, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitDead(p, ms = 15000) {
  const start = Date.now();
  while (alive(p)) {
    if (Date.now() - start > ms) {
      try {
        process.kill(p);
      } catch {
        /* ya murio */
      }
      await sleep(1500);
      return !alive(p);
    }
    await sleep(300);
  }
  return true;
}

// Con `shell: true` (npm.cmd en Windows) Node concatena los args sin escapar
// (warning DEP0190): se manda un unico comando con args internos.
function runNpm(args) {
  const [cmd, cmdArgs] = IS_WIN ? [[NPM, ...args].join(' '), []] : [NPM, args];
  return spawnSync(cmd, cmdArgs, { encoding: 'utf8', windowsHide: true, shell: IS_WIN, timeout: 180000 });
}

async function main() {
  log(`esperando que muera el server (pid ${pid})`);
  await waitDead(pid);
  await sleep(800);

  log(`instalando ${PACKAGE}@${target}`);
  const install = runNpm(['i', '-g', `${PACKAGE}@${target}`]);
  if (install.status !== 0) {
    log(`FALLO la instalacion: ${(install.stderr || install.stdout || '').trim()}`);
    log('Podes reintentar a mano: npm i -g ' + `${PACKAGE}@${target}`);
    return;
  }

  const rootOut = runNpm(['root', '-g']).stdout?.trim();
  const pkgDir = rootOut ? path.join(rootOut, ...PACKAGE.split('/')) : '';
  const bin = pkgDir ? path.join(pkgDir, 'harness', 'packages', 'cli', 'bin', 'tamnora.mjs') : '';
  if (!bin || !existsSync(bin)) {
    log(`instale pero no encontre el binario nuevo en ${pkgDir || '(npm root -g vacio)'}`);
    log('Levantalo a mano: tamnora server --start');
    return;
  }

  const args = [bin, 'server', '--stream', '--no-open'];
  if (port) args.push('--port', port);
  if (host) args.push('--host', host);
  if (cwd) args.push('--dir', cwd);
  log(`reiniciando: ${args.join(' ')}`);
  const env = { ...process.env, TAMNORA_DETACHED: '1' };
  if (home) env.TAMNORA_HOME = home;
  const child = spawn(process.execPath, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env,
  });
  child.unref();
  log(`server reiniciado (pid ${child.pid}).`);
}

main().catch((error) => log(`error: ${error?.stack ?? error}`));
