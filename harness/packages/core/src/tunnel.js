import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { bridgeStatePath } from './config/home.js';
import { pidAlive, killPidTree } from './pid.js';

/**
 * Tuneles publicos. v1 soporta tunnelmole (gratis, sin cuenta; URL aleatoria)
 * via `npx --yes tunnelmole <puerto>`.
 */

function killTree(child) {
  if (!child || child.killed) return;
  killPidTree(child.pid);
}

/**
 * Estado del bridge (escrito por `tamnora bridge`), si el supervisor sigue
 * vivo. Lo consulta el server para saber que hay un tunel publico activo y
 * ajustar el modelo de confianza (guards locales, cookie Secure).
 * Cache de 1 s: se lee en cada request sensible y el pid no cambia tan rapido.
 */
let tunnelCache = { key: null, at: 0, state: null };
export function tunnelState() {
  let statePath;
  try {
    statePath = bridgeStatePath();
  } catch {
    return null;
  }
  const now = Date.now();
  if (tunnelCache.key === statePath && now - tunnelCache.at < 1000) return tunnelCache.state;
  let state = null;
  try {
    const parsed = JSON.parse(readFileSync(statePath, 'utf8'));
    if (parsed?.pid && pidAlive(parsed.pid)) state = parsed;
  } catch {
    /* sin bridge */
  }
  tunnelCache = { key: statePath, at: now, state };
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
 * Relay propio (harness.tamnora.com): mailbox HTTP sobre cPanel (solo PHP).
 * El daemon no recibe conexiones: llama hacia afuera (a=poll), ejecuta cada
 * request contra el server local y empuja las respuestas (a=push).
 */
export function startRelay(port, opts = {}) {
  const relayUrl = String(opts.relayUrl ?? '').replace(/\/+$/, '');
  const token = String(opts.token ?? '');
  if (!relayUrl || !/^https?:\/\//.test(relayUrl)) {
    throw new Error('relay: falta tunnel.relayUrl (https://harness.tamnora.com/index.php)');
  }
  if (!token) throw new Error('relay: falta tunnel.token');
  const log = opts.log ?? (() => {});
  const local = `http://127.0.0.1:${port}`;
  const state = { stopped: false };

  const call = async (action, body = {}, { timeoutMs = 30000 } = {}) => {
    const res = await fetch(`${relayUrl}?a=${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, ...body }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`relay ${action}: HTTP ${res.status}`);
    return res.json();
  };

  async function push(rid, chunks) {
    await call('push', { rid, chunks }, { timeoutMs: 60000 });
  }

  async function handleRequest(row) {
    const envelope = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
    const method = envelope.method ?? 'GET';
    const path = String(envelope.path ?? '/');
    const target = `${local}${path.startsWith('/') ? path : `/${path}`}`;
    const init = { method, headers: { ...envelope.headers } };
    delete init.headers.host;
    if (envelope.body != null) init.body = envelope.body;
    const res = await fetch(target, init);
    const contentType = String(res.headers.get('content-type') ?? '');
    const flat = {};
    for (const header of ['content-type']) {
      const value = res.headers.get(header);
      if (value) flat[header] = value;
    }
    const cookies = res.headers.getSetCookie?.() ?? [];
    if (cookies.length) flat['set-cookie'] = cookies;

    if (!contentType.includes('text/event-stream')) {
      const buffer = Buffer.from(await res.arrayBuffer());
      await push(row.id, [
        {
          status: res.status,
          headers: flat,
          body: buffer.toString('base64'),
          done: true,
        },
      ]);
      return;
    }

    // SSE: reenviamos cada frame tal cual (el cliente sabe reconectar con cursor).
    let seq = 0;
    await push(row.id, [{ seq: seq++, status: res.status, headers: flat, done: false }]);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        let ev = '';
        let data = '';
        let id = null;
        for (const line of frame.split('\n')) {
          if (line.startsWith('event:')) ev = line.slice(6).trim();
          else if (line.startsWith('data:')) data += line.slice(5).trim();
          else if (line.startsWith('id:')) id = line.slice(3).trim();
        }
        if (!ev && !data) continue;
        await push(row.id, [{ seq: seq++, ev: ev || 'message', data, id, done: false }]);
      }
    }
    await push(row.id, [{ done: true }]);
  }

  async function pump() {
    const registered = await call('register', {}, { timeoutMs: 20000 });
    let cursor = Number(registered.cursor) || 0;
    log(`relay: conectado a ${relayUrl} (inbox desde ${cursor})`);
    while (!state.stopped) {
      let rows;
      try {
        const batch = await call('poll', { after: cursor, wait: 20 }, { timeoutMs: 40000 });
        rows = batch.rows ?? [];
      } catch (error) {
        if (state.stopped) break;
        log(`relay poll: ${error?.message ?? error}`);
        await new Promise((r) => setTimeout(r, 3000));
        continue;
      }
      for (const row of rows) {
        cursor = Math.max(cursor, Number(row.id) || 0);
        try {
          await handleRequest(row);
        } catch (error) {
          log(`relay request ${row.id}: ${error?.message ?? error}`);
          try {
            await push(row.id, [
              {
                status: 502,
                headers: { 'content-type': 'application/json; charset=utf-8' },
                body: Buffer.from(JSON.stringify({ error: `harness inaccesible: ${error?.message ?? error}` })).toString('base64'),
                done: true,
              },
            ]);
          } catch {
            /* nada */
          }
        }
      }
    }
  }

  pump().catch((error) => {
    if (!state.stopped) log(`relay pump: ${error?.message ?? error}`);
  });

  return {
    url: relayUrl,
    provider: 'relay',
    pid: 0,
    child: null,
    probeUrl: `${relayUrl}?a=status`,
    stop() {
      state.stopped = true;
    },
  };
}

/** Devuelve { url, provider, pid, stop }. provider 'none' no abre nada. */
export async function startTunnel(port, provider = 'tunnelmole', opts = {}) {
  const p = String(provider || 'tunnelmole').toLowerCase();
  if (p === 'none' || p === 'off' || p === '') return { url: '', provider: 'none', pid: 0, stop: () => {} };
  if (p === 'tunnelmole' || p === 'tmole') return startTunnelmole(port, opts);
  if (p === 'relay') return startRelay(port, opts);
  throw new Error(`proveedor de tunel no soportado: ${provider}`);
}
