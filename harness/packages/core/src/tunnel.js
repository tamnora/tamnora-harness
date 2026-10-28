import { spawn } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { bridgeStatePath } from './config/home.js';
import { pidAlive, killPidTree } from './pid.js';

/**
 * Acceso remoto. Proveedores:
 *  - tailscale: VPN mesh privada + `tailscale serve` (recomendado; sin exposicion).
 *  - tunnelmole: tunel publico gratis (URL aleatoria); solo para `preview`.
 */

function killTree(child) {
  if (!child || child.killed) return;
  killPidTree(child.pid);
}

/**
 * Estado del bridge (escrito por `tamnora bridge`), si el supervisor sigue
 * vivo. Lo consulta el server para saber que hay un tunel publico activo y
 * ajustar el modelo de confianza (guards locales, cookie Secure).
 * Cache de 1 s + invalidacion por mtime del archivo: se lee en cada request
 * sensible, pero un bridge.json nuevo (o borrado) se ve al instante.
 */
let tunnelCache = { key: null, mtime: null, at: 0, state: null };
export function tunnelState() {
  let statePath;
  try {
    statePath = bridgeStatePath();
  } catch {
    return null;
  }
  const now = Date.now();
  let mtime = null;
  try {
    mtime = statSync(statePath).mtimeMs;
  } catch {
    tunnelCache = { key: statePath, mtime: null, at: now, state: null };
    return null;
  }
  if (tunnelCache.key === statePath && tunnelCache.mtime === mtime && now - tunnelCache.at < 1000) {
    return tunnelCache.state;
  }
  let state = null;
  try {
    const parsed = JSON.parse(readFileSync(statePath, 'utf8'));
    // Tailscale es una red privada que entra por loopback: no es un tunel
    // publico, asi que no debe degradar los guards locales (`localOk`).
    if (parsed?.provider !== 'tailscale' && parsed?.pid && pidAlive(parsed.pid)) state = parsed;
  } catch {
    /* sin bridge */
  }
  tunnelCache = { key: statePath, mtime, at: now, state };
  return state;
}

/** True si hay un tunel publico activo hacia este server. */
export function tunnelActive() {
  return Boolean(tunnelState());
}

export function parseTunnelmoleUrls(text) {
  const urls = [...new Set(String(text).match(/https?:\/\/[a-z0-9-]+\.tunnelmole\.net/gi) || [])];
  return {
    https: urls.find((u) => u.startsWith('https')) || '',
    http: urls.find((u) => u.startsWith('http:')) || '',
  };
}

function spawnTunnel(bin, args, opts = {}) {
  const log = opts.log || (() => {});
  const parse = opts.parse || (() => ({ https: '', http: '' }));
  const timeoutMs = opts.timeoutMs || 90000;
  const label = opts.label || bin;
  const useShell = process.platform === 'win32';
  return new Promise((resolve, reject) => {
    let child;
    try {
      // En Windows `npx` es un shim .cmd y exige shell; ahi se manda un unico
      // comando (ver shellCommandLine): con array de args Node concatena sin
      // escapar y emite el warning DEP0190.
      const [cmd, cmdArgs] = useShell ? [shellCommandLine(bin, args), []] : [bin, args];
      child = (opts.spawnImpl || spawn)(cmd, cmdArgs, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        shell: useShell,
        detached: !useShell,
      });
    } catch (err) {
      reject(new Error(`no se pudo iniciar ${label}: ${err.message}`));
      return;
    }
    let buf = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      killTree(child);
      reject(new Error(`${label} no devolvio URL (${Math.round(timeoutMs / 1000)} s).`));
    }, timeoutMs);
    const feed = (data) => {
      buf += String(data);
      if (opts.verbose) process.stdout.write(String(data));
      const urls = parse(buf);
      const url = urls.https || urls.http;
      if (url) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        log(`${label}: ${url} -> localhost:${opts.port}`);
        resolve({ url, provider: opts.provider, pid: child.pid, child, stop: () => killTree(child) });
      }
    };
    child.stdout.on('data', feed);
    child.stderr.on('data', feed);
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`${label}: ${err.message}`));
    });
    child.on('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`${label} termino (codigo ${code})${buf ? `: ${buf.slice(0, 200).trim()}` : ''}`));
    });
  });
}

// Tunel publico para el feature `preview` (no lo usa `bridge`).
export function startTunnelmole(port, opts = {}) {
  return spawnTunnel('npx', ['--yes', 'tunnelmole', String(port)], {
    ...opts,
    port,
    provider: 'tunnelmole',
    label: 'tunnelmole',
    parse: parseTunnelmoleUrls,
  });
}

/**
 * Tailscale: VPN mesh (WireGuard). `tailscale serve` publica HTTPS dentro del
 * tailnet reenviando a loopback, asi que no hay exposicion publica y las
 * peticiones siguen siendo "locales" para el server. Proveedor recomendado.
 */
// Con `shell: true` Node concatena los args sin escapar (warning DEP0190): se
// arma un unico comando con args validados contra metacaracteres del shell.
const SAFE_SHELL_ARG = /^[^&|<>^%!"\r\n]+$/;

function shellCommandLine(bin, args) {
  for (const arg of args) {
    if (!SAFE_SHELL_ARG.test(String(arg))) {
      throw new Error(`argumento no permitido para ${bin}: "${arg}"`);
    }
  }
  return [bin, ...args].join(' ');
}

function runTailscale(args, opts = {}) {
  const timeoutMs = opts.timeoutMs || 15000;
  return new Promise((resolve, reject) => {
    let child;
    try {
      // `tailscale` es un ejecutable real (.exe en Windows): resuelve por PATH
      // sin shell, que ademas evita el warning DEP0190 de Node.
      child = (opts.spawnImpl || spawn)('tailscale', args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (err) {
      reject(err);
      return;
    }
    let out = '';
    let err = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      killTree(child);
      reject(new Error(`tailscale ${args.join(' ')} no respondio (${Math.round(timeoutMs / 1000)} s).`));
    }, timeoutMs);
    child.stdout.on('data', (data) => {
      out += String(data);
    });
    child.stderr.on('data', (data) => {
      err += String(data);
    });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`no se pudo ejecutar tailscale (${error.message}). Instalalo: https://tailscale.com/download`));
    });
    child.on('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) resolve({ stdout: out, stderr: err });
      else {
        const detail = err.trim() ? `: ${err.trim().slice(0, 200)}` : '';
        reject(new Error(`tailscale ${args.join(' ')} fallo (codigo ${code})${detail}`));
      }
    });
  });
}

/** Interpreta `tailscale status --json`: nombre DNS del nodo e IPv4 del tailnet. */
export function parseTailscaleStatus(json) {
  const data = typeof json === 'string' ? JSON.parse(json) : json ?? {};
  const dnsName = String(data?.Self?.DNSName ?? '').replace(/\.$/, '');
  const ipv4 = String((data?.Self?.TailscaleIPs ?? []).find((ip) => !String(ip).includes(':')) ?? '');
  return { dnsName, ipv4, connected: Boolean(dnsName) };
}

/** DNSName del nodo si Tailscale esta instalado y conectado. */
async function tailscaleDnsName() {
  let status;
  try {
    status = await runTailscale(['status', '--json']);
  } catch (error) {
    throw new Error(`tailscale no esta disponible: ${error.message}`);
  }
  let parsed;
  try {
    parsed = parseTailscaleStatus(status.stdout);
  } catch {
    throw new Error('no pude interpretar `tailscale status --json`.');
  }
  if (!parsed.connected) {
    throw new Error('Tailscale no esta conectado. Inicia sesion con `tailscale up`.');
  }
  return parsed.dnsName;
}

/** URL del handler HTTPS de `tailscale serve` (sin `:443`). */
export function tailscalePreviewUrl(dnsName, httpsPort = 8443) {
  const port = Number(httpsPort) || 8443;
  return `https://${dnsName}${port === 443 ? '' : `:${port}`}`;
}

export async function startTailscaleServe(port, opts = {}) {
  const log = opts.log ?? (() => {});
  const dnsName = await tailscaleDnsName();
  const backend = `http://127.0.0.1:${port}`;
  try {
    await runTailscale(['serve', '--bg', backend], { timeoutMs: 30000 });
  } catch (first) {
    try {
      await runTailscale(['serve', '--bg', String(port)], { timeoutMs: 30000 });
    } catch {
      throw new Error(`no pude publicar con \`tailscale serve\`: ${first.message}`);
    }
  }
  const url = `https://${dnsName}`;
  log(`tailscale: ${url} -> ${backend}`);
  return {
    url,
    provider: 'tailscale',
    pid: 0,
    child: null,
    probeUrl: `${url}/api/health`,
    stop: () => stopTailscaleServe().catch(() => {}),
  };
}

/**
 * Publica un puerto de dev en el tailnet para el panel de vista previa, en un
 * puerto HTTPS propio (default 8443) para NO pisar el `serve` de la consola en
 * 443. El `stop` es puntual (`--https=<p> off`): un `serve reset` borraria
 * tambien el bridge de la consola.
 */
export async function startTailscalePreview(port, opts = {}) {
  const log = opts.log ?? (() => {});
  const httpsPort = Number(opts.httpsPort) || 8443;
  const dnsName = await tailscaleDnsName();
  const backend = `http://127.0.0.1:${port}`;
  try {
    await runTailscale(['serve', '--bg', `--https=${httpsPort}`, backend], { timeoutMs: 30000 });
  } catch (error) {
    throw new Error(`no pude publicar la vista previa con \`tailscale serve\`: ${error.message}`);
  }
  const url = tailscalePreviewUrl(dnsName, httpsPort);
  log(`tailscale (preview): ${url} -> ${backend}`);
  return {
    url,
    provider: 'tailscale',
    port,
    pid: 0,
    child: null,
    stop: () => runTailscale(['serve', `--https=${httpsPort}`, 'off']).catch(() => {}),
  };
}

/** Estado de Tailscale (lanza si no esta instalado o no responde). */
export async function probeTailscale() {
  const { stdout } = await runTailscale(['status', '--json']);
  return parseTailscaleStatus(stdout);
}

/**
 * Apaga el handler `serve` de la consola (https 443) de forma puntual: un
 * `serve reset` borraria tambien los otros handlers (p.ej. el preview en 8443).
 */
export function stopTailscaleServe(opts = {}) {
  const httpsPort = Number(opts.httpsPort) || 443;
  return runTailscale(['serve', `--https=${httpsPort}`, 'off'], { timeoutMs: 30000, spawnImpl: opts.spawnImpl });
}

/**
 * Devuelve { url, provider, pid, stop }. provider 'none' no abre nada.
 * `opts.preview` usa el `serve` de un puerto HTTPS propio (8443) para no pisar el
 * bridge de la consola en 443.
 */
export async function startTunnel(port, provider = 'tunnelmole', opts = {}) {
  const p = String(provider || 'tunnelmole').toLowerCase();
  if (p === 'none' || p === 'off' || p === '') return { url: '', provider: 'none', pid: 0, stop: () => {} };
  if (p === 'tailscale' || p === 'ts') {
    return opts.preview ? startTailscalePreview(port, opts) : startTailscaleServe(port, opts);
  }
  if (p === 'tunnelmole' || p === 'tmole') return startTunnelmole(port, opts);
  throw new Error(`proveedor de tunel no soportado: ${provider}`);
}
