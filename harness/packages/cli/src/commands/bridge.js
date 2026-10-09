import {
  homeDir,
  ensureHome,
  ensureApp,
  writeApp,
  readApp,
  randomToken,
} from '../../../core/src/index.js';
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
import { startTunnel, probeTailscale, resetTailscaleServe } from '../lib/tunnel.js';
import { qrTerminal } from '../lib/qr.js';

// Tuneles publicos legacy: se retiran en la proxima version. `tunnelmole` se
// conserva solo para el feature de `preview` (no como proveedor de `bridge`).
const LEGACY_PROVIDERS = new Set(['tunnelmole', 'tmole', 'relay']);

function warnLegacy(provider) {
  const p = String(provider).toLowerCase();
  if (!LEGACY_PROVIDERS.has(p)) return;
  console.log(`Aviso: "${p}" es legacy (tunel publico) y se retirara en la proxima version.`);
  console.log('El camino recomendado es --tunnel tailscale (VPN privada).');
}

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
  return {
    port: num(values.port, app.port || 4517),
    provider: String(values.tunnel || app.tunnel?.provider || 'tailscale').toLowerCase(),
    app,
  };
}

/** Asegura la configuracion del relay (url + token) en app.json y la devuelve. */
function ensureRelayConfig(app) {
  const tunnel = { ...app.tunnel };
  if (!tunnel.relayUrl) {
    tunnel.relayUrl = process.env.TAMNORA_RELAY_URL || 'https://harness.tamnora.com/index.php';
  }
  if (!tunnel.token) {
    tunnel.token = process.env.TAMNORA_RELAY_TOKEN || randomToken(24);
    const current = readApp();
    writeApp({ ...current, tunnel: { ...current.tunnel, token: tunnel.token, relayUrl: tunnel.relayUrl } });
    console.log(`Token de relay nuevo (guardado en app.json): ${tunnel.token}`);
  }
  return tunnel;
}

async function cmdStart(values) {
  const { port, provider } = resolve(values);
  if (provider === 'none') {
    console.error('El tunel esta desactivado (provider "none"). Usa --tunnel tailscale (recomendado) o --tunnel tunnelmole.');
    return 1;
  }

  // Exponer el server a Internet sin usuario configurado deja /api/* abierto
  // (incluido /api/chat con tool bash): hay que pedirlo explicito.
  const app = ensureApp();
  if (!app.user?.password && !values.insecure) {
    console.error('No hay usuario configurado: por el tunel cualquiera con la URL tendria acceso total.');
    console.error('Crea uno con: tamnora user --name <usuario> --password <clave>');
    console.error('Si igual queres abrirlo sin proteccion: tamnora bridge --insecure');
    return 1;
  }

  if (provider === 'tailscale' || provider === 'ts') {
    try {
      const status = await probeTailscale();
      if (!status.connected) throw new Error('Tailscale no esta conectado. Inicia sesion con `tailscale up`.');
    } catch (error) {
      console.error(error.message);
      console.error('Instala Tailscale (https://tailscale.com/download) o usa --tunnel tunnelmole (legacy).');
      return 1;
    }
  } else {
    warnLegacy(provider);
  }

  if (provider === 'tunnelmole' || provider === 'tmole') {
    console.log('Aviso: tunnelmole gratuito admite una sola conexion; si abriste el');
    console.log('preview de la consola, cerralo (o el bridge) antes de usar el otro.');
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
  const { child, isDead } = spawnDetached(args, { envFlag: 'TAMNORA_BRIDGE_CHILD' });
  console.log(`Abriendo acceso remoto (${provider}) en el puerto ${port}...`);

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

/** URL publica para el celular: la consola agregada al relay con el token. */
function relayConsoleUrl(extra) {
  const base = String(extra.relayUrl ?? '').replace(/\/+$/, '').replace(/index\.php$/, '').replace(/\/$/, '');
  return `${base}/console/?t=${extra.token}`;
}

/**
 * Tailscale es configuracion persistente (`tailscale serve`), no un proceso:
 * no hay health-check ni bucle de reconexion, solo esperar la senal de apagado.
 */
async function runTailscaleForeground(values, port) {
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

async function runForeground(values) {
  const { port, provider, app } = resolve(values);
  if (provider === 'tailscale' || provider === 'ts') return runTailscaleForeground(values, port);
  const log = createFileLogger(bridgeLogPath());
  const extra = { provider };
  if (provider === 'relay') {
    const relay = ensureRelayConfig(app);
    extra.relayUrl = relay.relayUrl;
    extra.token = relay.token;
  }

  // Senal de apagado: el supervisor de abajo la consulta entre intentos.
  let interrupted = false;
  let notifyInterrupt = null;
  const interruptPromise = new Promise((r) => {
    notifyInterrupt = r;
  });
  const shutdown = () => {
    interrupted = true;
    notifyInterrupt();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  const sleep = (ms) =>
    new Promise((r) => {
      const t = setTimeout(r, ms);
      interruptPromise.then(() => {
        clearTimeout(t);
        r();
      });
    });

  // Supervision: si el proceso del tunel muere (el servicio gratuito lo hace a
  // menudo), reconecta con backoff y reescribe el estado con la URL nueva.
  let attempt = 0;
  let tun;
  for (;;) {
    try {
      tun = await startTunnel(port, provider, { log, verbose: values.verbose, ...extra });
    } catch (err) {
      if (interrupted) break;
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
      publicUrl: provider === 'relay' ? relayConsoleUrl(extra) : undefined,
      provider: tun.provider,
      port,
      childPid: tun.pid,
      startedAt: new Date().toISOString(),
    });
    printStatus(readBridgeState(), true);
    log(`Tunel publico: ${tun.url}`);
    attempt = 0;

    const exitCode = await new Promise((r) => {
      // Health-check cada 60 s: si la URL publica deja de responder dos veces
      // seguidas, matamos el tunel y el supervisor abre otro.
      let fails = 0;
      const probe = async () => {
        const probeUrl = tun.probeUrl ?? `${tun.url}/api/health`;
        try {
          const res = await fetch(probeUrl, { signal: AbortSignal.timeout(8000) });
          if (res.ok) fails = 0;
          else fails += 1;
        } catch {
          fails += 1;
        }
        if (fails >= 2) {
          log(`La URL publica no responde (${tun.url}); reiniciando el tunel...`);
          tun.stop();
        }
      };
      const health = setInterval(probe, 60000);
      health.unref?.();
      tun.child?.once('exit', (code) => {
        clearInterval(health);
        r(code ?? 1);
      });
      if (!tun.child) {
        clearInterval(health);
        r(0);
      }
      interruptPromise.then(() => {
        clearInterval(health);
        r('signal');
      });
    });

    if (interrupted || exitCode === 'signal') break;
    attempt += 1;
    const wait = Math.min(30000, 2000 * attempt);
    log(`El tunel termino (codigo ${exitCode}); reconectando en ${Math.round(wait / 1000)} s...`);
    await sleep(wait);
  }

  try {
    tun?.stop?.();
  } catch {
    /* nada */
  }
  clearBridgeState();
  return 0;
}

async function cmdReload(values) {
  // Leer el estado ANTES de parar: clearBridgeState borra el archivo y despues
  // no habria nada que esperar (el tunel viejo seguia muriendo).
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
  if (state?.provider === 'tailscale') {
    try {
      await resetTailscaleServe();
      stopped.push('tailscale serve');
    } catch (error) {
      console.log(`No pude ejecutar tailscale serve reset: ${error.message}`);
    }
  }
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
  const shown = state.publicUrl || state.url;
  console.log(`Bridge corriendo (pid ${state.pid})`);
  console.log(`  url     : ${shown}`);
  console.log(`  proveedor: ${state.provider}   puerto local: ${state.port}`);
  if (state.provider === 'tailscale') console.log('  red     : privada (tailnet; solo tus dispositivos)');
  console.log(`  casa    : ${homeDir()}`);
  if (withQr && state.url) {
    const art = qrTerminal(shown, 2);
    if (art) {
      console.log('');
      console.log(art);
      console.log(`  escanea para abrir ${shown}`);
    }
  }
}

function printHelp() {
  console.log(`Uso: tamnora bridge [accion] [opciones]

Da acceso remoto al server local y muestra la URL + QR.

Acciones:
  --start           Abre el acceso en segundo plano + QR (default)
  --reload          Reinicia
  --stop            Cierra
  --status          Estado y URL
  --foreground      Corre en primer plano (debug)

Opciones:
  --tunnel <prov>   Proveedor (default: el de app.json; hoy: tailscale)
                    tailscale  VPN privada via \`tailscale serve\` (recomendado)
                    tunnelmole tunel publico gratis, URL aleatoria (legacy*)
                    relay      mailbox propio en harness.tamnora.com (legacy*)

Tailscale requiere instalarlo y estar logueado (https://tailscale.com/download).

* Los tuneles publicos (tunnelmole/relay) se retiran en la proxima version.
  tunnelmole se conserva solo para el feature de "preview".`);
}
