import { spawn } from 'node:child_process';
import { connect } from 'node:net';

const RUN_TIMEOUT_MS = 8000;
const PROBE_TIMEOUT_MS = 500;

/** Run a command, resolving `{ code, stdout }` (never rejects). */
function run(command, args, { timeout = RUN_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(command, args, { windowsHide: true });
    } catch {
      resolve({ code: -1, stdout: '' });
      return;
    }
    let stdout = '';
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // already gone
      }
      finish({ code: -1, stdout });
    }, timeout);
    child.stdout?.on('data', (chunk) => {
      if (stdout.length < 20000) stdout += chunk.toString();
    });
    child.on('error', () => finish({ code: -1, stdout }));
    child.on('close', (code) => finish({ code: code ?? -1, stdout }));
  });
}

function uniquePids(values) {
  return [...new Set(values.map(Number).filter((pid) => Number.isInteger(pid) && pid > 0))];
}

/** Find PIDs listening on a TCP/UDP port (Windows `netstat`). */
async function pidsOnWindows(port) {
  const { stdout } = await run('netstat', ['-ano']);
  const pids = [];
  for (const line of stdout.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/);
    if (fields.length < 4) continue;
    if (fields[0].toUpperCase() !== 'TCP' && fields[0].toUpperCase() !== 'UDP') continue;
    if (!fields[1].endsWith(`:${port}`)) continue;
    pids.push(fields[fields.length - 1]);
  }
  return uniquePids(pids);
}

/** Find PIDs listening on a port (Unix: lsof, fuser or ss). */
async function pidsOnUnix(port) {
  const lsof = await run('lsof', ['-ti', `tcp:${port}`]);
  if (lsof.code === 0 && lsof.stdout.trim()) {
    return uniquePids(lsof.stdout.split(/\s+/));
  }
  const fuser = await run('fuser', [`${port}/tcp`]);
  if (fuser.code === 0 && fuser.stdout.trim()) {
    return uniquePids(fuser.stdout.match(/\d+/g) ?? []);
  }
  const ss = await run('ss', ['-ltnp', `sport = :${port}`]);
  if (ss.code === 0 && ss.stdout.trim()) {
    return uniquePids([...ss.stdout.matchAll(/pid=(\d+)/g)].map((match) => match[1]));
  }
  return [];
}

function validPort(port) {
  const value = Number(port);
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error('Puerto inválido (usá 1-65535).');
  }
  return value;
}

/** PIDs escuchando en `port` (Windows `netstat` o Unix lsof/fuser/ss). */
export async function pidsOnPort(port) {
  const value = validPort(port);
  return process.platform === 'win32' ? pidsOnWindows(value) : pidsOnUnix(value);
}

/**
 * Estado de un puerto.
 * @returns {Promise<{port:number,listening:boolean,pids:number[]}>}
 */
export async function portInfo(port) {
  const value = validPort(port);
  const pids = await pidsOnPort(value);
  return { port: value, listening: pids.length > 0, pids };
}

/**
 * Prueba barata de "hay algo escuchando en 127.0.0.1:<port>": conecta de verdad,
 * en vez de lanzar `netstat`/`lsof` como `pidsOnPort`. `tailscale serve` solo
 * proxya `http://127.0.0.1`, asi que sin esto un dev server escuchando en `::1`
 * o en la IP de la LAN da un 502 mudo al abrir el tunel.
 * @returns {Promise<{port:number,listening:boolean,code:string}>}
 */
export async function probeLocalPort(port, { timeoutMs = PROBE_TIMEOUT_MS } = {}) {
  const value = validPort(port);
  return new Promise((resolve) => {
    let settled = false;
    let socket;
    const finish = (listening, code) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {
        // ya cerrado
      }
      resolve({ port: value, listening, code });
    };
    try {
      socket = connect({ host: '127.0.0.1', port: value });
    } catch (error) {
      resolve({ port: value, listening: false, code: error.code || 'ERROR' });
      return;
    }
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true, ''));
    socket.once('timeout', () => finish(false, 'ETIMEDOUT'));
    socket.once('error', (error) => finish(false, error.code || 'ERROR'));
  });
}

/**
 * Kill every process listening on `port`.
 * @returns {Promise<{port:number,pids:number[],killed:number[],errors:string[]}>}
 */
export async function killPort(port) {
  const value = validPort(port);
  const pids = await pidsOnPort(value);
  const killed = [];
  const errors = [];
  for (const pid of pids) {
    const result =
      process.platform === 'win32'
        ? await run('taskkill', ['/PID', String(pid), '/T', '/F'])
        : await run('kill', ['-9', String(pid)]);
    if (result.code === 0) killed.push(pid);
    else errors.push(String(pid));
  }
  return { port: value, pids, killed, errors };
}
