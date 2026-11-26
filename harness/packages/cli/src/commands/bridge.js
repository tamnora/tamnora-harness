import { homeDir, ensureHome, ensureApp } from '../../../core/src/index.js';
import { parse, num } from '../lib/util.js';
import {
  applyHomeOverride,
  killPid,
  pidAlive,
  bridgeState,
  createFileLogger,
  spawnDetached,
  waitForState,
  tailLines,
  bridgeLogPath,
} from '../lib/daemon.js';
import { startTunnel, probeTailscale, stopTailscaleServe } from '../lib/tunnel.js';
import { qrTerminal } from '../lib/qr.js';

const OPTIONS = {
  start: { type: 'boolean' },
  reload: { type: 'boolean' },
  stop: { type: 'boolean' },
  status: { type: 'boolean' },
  foreground: { type: 'boolean' },
  stream: { type: 'boolean' },
  insecure: { type: 'boolean' },
  tunnel: { type: 'string' },
  port: { type: 'string' },
  home: { type: 'string' },
  verbose: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

const readBridgeState = () => bridgeState.read();
const writeBridgeState = (data) => bridgeState.write(data);
const clearBridgeState = () => bridgeState.clear();

const isTailscale = (provider) => provider === 'tailscale' || provider === 'ts';

export async function bridgeCommand(argv) {
  const { values } = parse(argv, OPTIONS);
  if (values.help) {
    printHelp();
    return 0;
  }
  if (values.home) {
    applyHomeOverride(values);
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
  const requested = values.tunnel ? String(values.tunnel).toLowerCase() : '';
  return {
    port: num(values.port, app.port || 4517),
    provider: requested || String(app.tunnel?.provider || 'tailscale').toLowerCase(),
    app,
  };
}

async function cmdStart(values) {
  const { port, provider } = resolve(values);
  if (provider === 'none') {
    console.error('El acceso remoto esta desactivado (provider "none"). Usa --tunnel tailscale.');
    return 1;
  }
  if (!isTailscale(provider)) {
    console.error(`Proveedor no soportado: "${provider}". El acceso remoto usa Tailscale.`);
    return 1;
  }

  // Por la red privada igual conviene un usuario: defensa en profundidad.
  const app = ensureApp();
  if (!app.user?.password && !values.insecure) {
    console.error('No hay usuario configurado: sin login cualquiera en tu tailnet tendria acceso total.');
    console.error('Crea uno con: tamnora user --name <usuario> --password <clave>');
    console.error('Si igual queres abrirlo sin proteccion: tamnora bridge --insecure');
    return 1;
  }

  try {
    const status = await probeTailscale();
    if (!status.connected) throw new Error('Tailscale no esta conectado. Inicia sesion con `tailscale up`.');
  } catch (error) {
    console.error(error.message);
    console.error('Instala Tailscale: https://tailscale.com/download');
    return 1;
  }

  const current = readBridgeState();
  if (current && pidAlive(current.pid)) {
    console.log(`Bridge ya esta corriendo (pid ${current.pid}).`);
    printStatus(current);
    return 0;
  }

  const bin = process.argv[1];
  const args = [bin, 'bridge', '--foreground', '--port', String(port)];
  if (process.env.TAMNORA_HOME) args.push('--home', process.env.TAMNORA_HOME);
  if (values.verbose) args.push('--verbose');
  const { child, isDead } = spawnDetached(args, { envFlag: 'TAMNORA_BRIDGE_CHILD' });
  console.log(`Abriendo acceso remoto (tailscale) en el puerto ${port}...`);

  const state = await waitForState(() => readBridgeState(), {
    childPid: child.pid,
    isDead,
    timeoutMs: 90000,
    tickMs: 500,
  });
  if (!state) {
    const tail = tailLines(bridgeLogPath(), 8);
    if (tail) console.log(tail);
    console.log('No pude abrir el acceso remoto. Revisa: tamnora bridge --status');
    return 1;
  }
  printStatus(state, true);
  return 0;
}

/**
 * Tailscale es configuracion persistente (`tailscale serve`), no un proceso:
 * no hay health-check ni bucle de reconexion, solo esperar la senal de apagado.
 */
async function runForeground(values) {
  const { port, provider } = resolve(values);
  if (!isTailscale(provider)) {
    console.error(`Proveedor no soportado: "${provider}". El acceso remoto usa Tailscale.`);
    return 1;
  }
  const log = createFileLogger(bridgeLogPath());
  let tun;
  try {
    tun = await startTunnel(port, 'tailscale', { log, verbose: values.verbose });
  } catch (error) {
    log(`ERROR: ${error.message}`);
    console.error(error.message);
    return 1;
  }
  writeBridgeState({
    pid: process.pid,
    url: tun.url,
    provider: 'tailscale',
    port,
    childPid: 0,
    startedAt: new Date().toISOString(),
  });
  printStatus(readBridgeState(), true);
  log(`Tailscale: ${tun.url}`);
  // Sin proceso hijo ni timers, el event loop quedaria vacio y node saldria:
  // un timer referenced mantiene vivo al supervisor hasta la senal de apagado.
  await new Promise((resolve) => {
    const keepAlive = setInterval(() => {}, 1 << 30);
    const stop = () => {
      clearInterval(keepAlive);
      resolve();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
  try {
    await tun.stop?.();
  } catch {
    /* nada */
  }
  clearBridgeState();
  return 0;
}

async function cmdReload(values) {
  // Leer el estado ANTES de parar: clearBridgeState borra el archivo y despues
  // no habria nada que esperar.
  const previous = readBridgeState();
  await cmdStop();
  for (let i = 0; i < 25 && previous?.pid && pidAlive(previous.pid); i++) {
    await new Promise((r) => setTimeout(r, 200));
  }
  return cmdStart(values);
}

async function cmdStop() {
  const state = readBridgeState();
  const stopped = [];
  if (!state) {
    console.log('El bridge no esta corriendo.');
    return 0;
  }
  try {
    await stopTailscaleServe();
    stopped.push('tailscale serve');
  } catch (error) {
    console.log(`No pude detener tailscale serve: ${error.message}`);
  }
  // Mata el supervisor si quedo vivo.
  if (state.pid && pidAlive(state.pid)) {
    killPid(state.pid);
    stopped.push(`bridge ${state.pid}`);
  }
  clearBridgeState();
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
  console.log('  red     : privada (tailnet; solo tus dispositivos)');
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

function printHelp() {
  console.log(`Uso: tamnora bridge [accion] [opciones]

Da acceso remoto al server local con Tailscale (VPN privada) y muestra la URL + QR.

Acciones:
  --start           Abre el acceso en segundo plano + QR (default)
  --reload          Reinicia
  --stop            Cierra el serve de la consola (--https=443 off)
  --status          Estado y URL
  --foreground      Corre en primer plano (debug); --stream es equivalente

Opciones:
  --port <n>        Puerto local a exponer (default: el del server)
  --tunnel <p>      Proveedor: tailscale | ts (default: el de app.json)
  --home <path>     Casa de Tamnora (default: TAMNORA_HOME o datos del sistema)
  --insecure        Permitir el acceso sin usuario configurado (peligroso)
  --verbose         Log detallado de tailscale en el bridge

Requiere Tailscale instalado y logueado (https://tailscale.com/download) en la PC
y en el dispositivo remoto.`);
}
