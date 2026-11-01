#!/usr/bin/env node
// Reinicio disparado desde la consola (POST /api/server/restart).
//
// Corre detached: espera a que el server viejo muera (libera el puerto y, en
// Windows, los archivos) y lo vuelve a levantar con el mismo comando con que
// arranco (el argv serializado por el server), sin tocar la instalacion. Todo se
// loguea en el log del server para diagnosticar desde `tamnora server --logs`.

import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import path from 'node:path';

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : '';
}

const pid = Number(arg('pid')) || 0;
const home = arg('home') || process.env.TAMNORA_HOME || '';
let argv = [];
try {
  argv = JSON.parse(arg('argv') || '[]');
} catch {
  argv = [];
}

function defaultHome() {
  if (process.env.APPDATA) return path.join(process.env.APPDATA, 'tamnora');
  if (process.platform === 'darwin') {
    return path.join(process.env.HOME || '', 'Library', 'Application Support', 'tamnora');
  }
  return path.join(process.env.HOME || process.env.USERPROFILE || '', '.config', 'tamnora');
}

function log(line) {
  const text = `[${new Date().toISOString()}] restart: ${line}`;
  try {
    appendFileSync(path.join(home || defaultHome(), 'logs', 'server.log'), `${text}\n`);
  } catch {
    /* sin log seguimos: el reinicio es lo importante */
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

async function main() {
  log(`esperando que muera el server (pid ${pid})`);
  await waitDead(pid);
  await sleep(800);

  if (!Array.isArray(argv) || !argv.length) {
    log('no llego el argv que relanzar; levantalo a mano: tamnora server');
    return;
  }

  log(`reiniciando: ${process.execPath} ${argv.join(' ')}`);
  const env = { ...process.env, TAMNORA_DETACHED: '1' };
  if (home) env.TAMNORA_HOME = home;
  const child = spawn(process.execPath, argv, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env,
  });
  child.unref();
  log(`server reiniciado (pid ${child.pid}).`);
}

main().catch((error) => log(`error: ${error?.stack ?? error}`));
