import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, unlinkSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import {
  setHome,
  homeDir,
  ensureHome,
  ensureApp,
  bridgeStatePath,
  bridgeLogPath,
} from '../../../core/src/index.js';
import { parse, num } from '../lib/util.js';
import { killPid, pidAlive } from '../lib/daemon.js';
import { startTunnel } from '../lib/tunnel.js';
import { qrTerminal } from '../lib/qr.js';

const OPTIONS = {
  start: { type: 'boolean' },
  reload: { type: 'boolean' },
  stop: { type: 'boolean' },
  status: { type: 'boolean' },
  foreground: { type: 'boolean' },
  stream: { type: 'boolean' },
  tunnel: { type: 'string' },
  port: { type: 'string' },
  home: { type: 'string' },
  verbose: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

function readBridgeState() {
  try {
    return JSON.parse(readFileSync(bridgeStatePath(), 'utf8'));
  } catch {
    return null;
  }
}

function writeBridgeState(data) {
  ensureHome();
  writeFileSync(bridgeStatePath(), `${JSON.stringify(data, null, 2)}\n`);
}

function clearBridgeState() {
  try {
    unlinkSync(bridgeStatePath());
  } catch {
    /* nada */
  }
}

export async function bridgeCommand(argv) {
  const { values } = parse(argv, OPTIONS);
  if (values.help) {
    printHelp();
    return 0;
  }
  if (values.home) {
    setHome(values.home);
    process.env.TAMNORA_HOME = path.resolve(values.home);
  }

  if (values.stop) return cmdStop();
  if (values.status) return cmdStatus();

  const isChild = Boolean(process.env.TAMNORA_BRIDGE_CHILD);
  if (isChild || values.foreground || values.stream) return runForeground(values);
  if (values.reload) return cmdReload(values);
  return cmdStart(values);
}

function resolve(values) {
  ensureHome();
  const app = ensureApp();
  return {
    port: num(values.port, app.port || 4517),
    provider: String(values.tunnel || app.tunnel?.provider || 'tunnelmole').toLowerCase(),
  };
}

async function cmdStart(values) {
  const { port, provider } = resolve(values);
  if (provider === 'none') {
    console.error('El tunel esta desactivado (provider "none"). Usa --tunnel tunnelmole.');
    return 1;
  }

  const current = readBridgeState();
  if (current && pidAlive(current.pid)) {
    console.log(`Bridge ya esta corriendo (pid ${current.pid}).`);
    printStatus(current);
    return 0;
  }

  const bin = process.argv[1];
  const args = [bin, 'bridge', '--foreground', '--port', String(port), '--tunnel', provider];
  if (process.env.TAMNORA_HOME) args.push('--home', process.env.TAMNORA_HOME);
  if (values.verbose) args.push('--verbose');
  const child = spawn(process.execPath, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, TAMNORA_BRIDGE_CHILD: '1' },
  });
  child.unref();
  let dead = false;
  child.on('exit', () => {
    dead = true;
  });
  console.log(`Abriendo tunel (${provider}) en el puerto ${port}...`);

  const state = await waitForBridge(child.pid, () => dead, 90000);
  if (!state) {
    const tail = tailBridgeLog(8);
    if (tail) console.log(tail);
    console.log('No pude abrir el tunel. Revisa: tamnora bridge --status');
    return 1;
  }
  printStatus(state, true);
  return 0;
}

async function runForeground(values) {
  const { port, provider } = resolve(values);
  const log = (line) => {
    const text = `[${new Date().toISOString()}] ${line}`;
    try {
      ensureHome();
      appendFileSync(bridgeLogPath(), `${text}\n`);
    } catch {
      /* nada */
    }
    console.log(text);
  };

  let tun;
  try {
    tun = await startTunnel(port, provider, { log, verbose: values.verbose });
  } catch (err) {
    log(`ERROR: ${err.message}`);
    return 1;
  }
  if (!tun.url) {
    log('ERROR: el tunel no devolvio URL.');
    return 1;
  }

  writeBridgeState({
    pid: process.pid,
    url: tun.url,
    provider: tun.provider,
    port,
    childPid: tun.pid,
    startedAt: new Date().toISOString(),
  });
  printStatus(readBridgeState(), true);
  log(`Tunel publico: ${tun.url}`);

  return new Promise((resolve) => {
    let closing = false;
    const shutdown = () => {
      if (closing) return;
      closing = true;
      try {
        tun.stop();
      } catch {
        /* nada */
      }
      clearBridgeState();
      resolve(0);
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  });
}

async function cmdReload(values) {
  await cmdStop();
  const current = readBridgeState();
  for (let i = 0; i < 25 && current && pidAlive(current.pid); i++) {
    await new Promise((r) => setTimeout(r, 200));
  }
  return cmdStart(values);
}

async function cmdStop() {
  const state = readBridgeState();
  const stopped = [];
  // Mata el supervisor y tambien el proceso del tunel (aunque el supervisor
  // haya muerto y haya quedado huerfano).
  if (state?.pid && pidAlive(state.pid)) {
    killPid(state.pid);
    stopped.push(`bridge ${state.pid}`);
  }
  if (state?.childPid && pidAlive(state.childPid)) {
    killPid(state.childPid);
    stopped.push(`tunel ${state.childPid}`);
  }
  clearBridgeState();
  if (!stopped.length) {
    console.log('El bridge no esta corriendo.');
    return 0;
  }
  console.log(`Bridge detenido (${stopped.join(', ')}).`);
  return 0;
}

async function cmdStatus() {
  const state = readBridgeState();
  if (!state || !pidAlive(state.pid)) {
    console.log('Bridge detenido.');
    return 0;
  }
  printStatus(state);
  return 0;
}

function printStatus(state, withQr = false) {
  console.log(`Bridge corriendo (pid ${state.pid})`);
  console.log(`  url     : ${state.url}`);
  console.log(`  proveedor: ${state.provider}   puerto local: ${state.port}`);
  console.log(`  casa    : ${homeDir()}`);
  if (withQr && state.url) {
    const art = qrTerminal(state.url, 2);
    if (art) {
      console.log('');
      console.log(art);
      console.log(`  escanea para abrir ${state.url}`);
    }
  }
}

function tailBridgeLog(n) {
  try {
    const lines = readFileSync(bridgeLogPath(), 'utf8')
      .split(/\r?\n/)
      .filter((l) => l.trim() !== '');
    return lines.slice(-n).join('\n');
  } catch {
    return '';
  }
}

function waitForBridge(childPid, isDead, timeoutMs) {
  return new Promise((resolve) => {
    const start = Date.now();
    const tick = () => {
      if (isDead()) return resolve(null);
      const state = readBridgeState();
      if (state && state.pid && pidAlive(state.pid) && (!childPid || state.pid === childPid)) return resolve(state);
      if (Date.now() - start > timeoutMs) return resolve(null);
      setTimeout(tick, 500);
    };
    tick();
  });
}

function printHelp() {
  console.log(`Uso: tamnora bridge [accion] [opciones]

Abre un tunel publico (tunnelmole) hacia el server local para trabajar remoto.

Acciones:
  --start           Abre el tunel en segundo plano + QR (default)
  --reload          Reinicia el tunel
  --stop            Cierra el tunel
  --status          Estado y URL publica
  --foreground      Corre en primer plano (debug)

Opciones:
  --tunnel <prov>   Proveedor (default: el de app.json; hoy: tunnelmole)
  --port <n>        Puerto local a exponer (default: el del server)
  --home <path>     Casa de Tamnora (default: TAMNORA_HOME o datos del sistema)`);
}
