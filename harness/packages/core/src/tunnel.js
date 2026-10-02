import { spawn } from 'node:child_process';

/**
 * Tuneles publicos. v1 soporta tunnelmole (gratis, sin cuenta; URL aleatoria)
 * via `npx --yes tunnelmole <puerto>`.
 */

function killTree(child) {
  if (!child || child.killed) return;
  const pid = child.pid;
  try {
    if (process.platform === 'win32' && pid) {
      spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
    } else {
      if (pid) {
        try {
          process.kill(-pid, 'SIGTERM');
        } catch {
          /* sin grupo */
        }
      }
      try {
        child.kill('SIGTERM');
      } catch {
        /* ya murio */
      }
    }
  } catch {
    /* ya murio */
  }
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
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(bin, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        shell: process.platform === 'win32',
        detached: process.platform !== 'win32',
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
        resolve({ url, provider: opts.provider, pid: child.pid, stop: () => killTree(child) });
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

export function startTunnelmole(port, opts = {}) {
  return spawnTunnel('npx', ['--yes', 'tunnelmole', String(port)], {
    ...opts,
    port,
    provider: 'tunnelmole',
    label: 'tunnelmole',
    parse: parseTunnelmoleUrls,
  });
}

/** Devuelve { url, provider, pid, stop }. provider 'none' no abre nada. */
export async function startTunnel(port, provider = 'tunnelmole', opts = {}) {
  const p = String(provider || 'tunnelmole').toLowerCase();
  if (p === 'none' || p === 'off' || p === '') return { url: '', provider: 'none', pid: 0, stop: () => {} };
  if (p === 'tunnelmole' || p === 'tmole') return startTunnelmole(port, opts);
  throw new Error(`proveedor de tunel no soportado: ${provider}`);
}
