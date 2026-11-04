import { spawn } from 'node:child_process';
import { killPidTree } from './pid.js';

/**
 * Acceso remoto por tailscale: VPN mesh privada + `tailscale serve`, que
 * publica HTTPS dentro del tailnet reenviando a loopback. No hay proveedor
 * publico: lo unico que sale de la maquina es lo que ya esta en la red privada
 * del usuario.
 */

function killTree(child) {
  if (!child || child.killed) return;
  killPidTree(child.pid);
}

/**
 * Tailscale: VPN mesh (WireGuard). `tailscale serve` publica HTTPS dentro del
 * tailnet reenviando a loopback, asi que las peticiones siguen siendo "locales"
 * para el server.
 */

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
export async function startTunnel(port, provider = 'tailscale', opts = {}) {
  const p = String(provider || 'tailscale').toLowerCase();
  if (p === 'none' || p === 'off' || p === '') return { url: '', provider: 'none', pid: 0, stop: () => {} };
  if (p === 'tailscale' || p === 'ts') {
    return opts.preview ? startTailscalePreview(port, opts) : startTailscaleServe(port, opts);
  }
  throw new Error(`proveedor de tunel no soportado: ${provider}`);
}
