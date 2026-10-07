import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import {
  setHome,
  ensureHome,
  runtimePath,
  pidPath,
  bridgeStatePath,
  serverLogPath,
  bridgeLogPath,
  killPidTree,
  pidAlive,
} from '../../../core/src/index.js';

/** Mata un proceso y su arbol de hijos (taskkill en Windows; grupo en POSIX). */
export function killPid(pid) {
  killPidTree(pid);
}

export { pidAlive };

/** Crea `setHome` + env TAMNORA_HOME a partir de `--home` (comun a CLI commands). */
export function applyHomeOverride(values) {
  if (!values?.home) return;
  setHome(values.home);
  process.env.TAMNORA_HOME = path.resolve(values.home);
}

/** read/write/clear de un archivo JSON de estado (runtime del server, bridge). */
function jsonStateIO(file, { extraClear = [] } = {}) {
  return {
    read() {
      try {
        return JSON.parse(readFileSync(file, 'utf8'));
      } catch {
        return null;
      }
    },
    write(data) {
      ensureHome();
      try {
        writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
      } catch {
        /* sin estado no detenemos nada */
      }
    },
    clear() {
      for (const f of [file, ...extraClear]) {
        try {
          unlinkSync(f);
        } catch {
          /* nada */
        }
      }
    },
  };
}

export const runtimeState = jsonStateIO(runtimePath(), { extraClear: [pidPath()] });
export const bridgeState = jsonStateIO(bridgeStatePath());

export function readRuntime() {
  return runtimeState.read();
}
export function writeRuntime(data) {
  runtimeState.write(data);
}
export function clearRuntime() {
  runtimeState.clear();
}

/** Logger con timestamp a archivo + consola (server, bridge, tunnel). */
export function createFileLogger(logPath) {
  return (line) => {
    const text = `[${new Date().toISOString()}] ${line}`;
    try {
      ensureHome();
      appendFileSync(logPath, `${text}\n`);
    } catch {
      /* sin log no detenemos nada */
    }
    console.log(text);
  };
}

/** Hijo detached con un flag de env que marca que es el proceso child. */
export function spawnDetached(args, { envFlag, env = process.env } = {}) {
  const child = spawn(process.execPath, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: envFlag ? { ...env, [envFlag]: '1' } : { ...env },
  });
  child.unref();
  let dead = false;
  child.on('exit', () => {
    dead = true;
  });
  return { child, isDead: () => dead };
}

/**
 * Espera a que `readFn()` devuelva un estado cuyo pid este vivo (y sea el
 * child esperado, si hay). Null si el child murio o vencio el timeout.
 */
export function waitForState(readFn, { childPid, isDead = () => false, timeoutMs = 30000, tickMs = 400 } = {}) {
  return new Promise((resolve) => {
    const start = Date.now();
    const tick = () => {
      if (isDead()) return resolve(null);
      const state = readFn();
      if (state?.pid && pidAlive(state.pid) && (!childPid || state.pid === childPid)) return resolve(state);
      if (Date.now() - start > timeoutMs) return resolve(null);
      setTimeout(tick, tickMs);
    };
    tick();
  });
}

/** PIDs escuchando en un puerto TCP (netstat en Windows; lsof en el resto). */
export function portOwnerPids(port) {
  try {
    const win = process.platform === 'win32';
    const r = spawnSync(
      win ? 'netstat' : 'lsof',
      win ? ['-ano', '-p', 'tcp'] : ['-t', '-i', `tcp:${port}`, '-s', 'tcp:listen'],
      { encoding: 'utf8', windowsHide: true, timeout: 15000 }
    );
    if (r.error || !r.stdout) return [];
    if (!win) {
      return String(r.stdout)
        .split(/\s+/)
        .map((n) => parseInt(n, 10))
        .filter((p) => p > 0);
    }
    const re = new RegExp(`:${port}\\s`);
    const pids = new Set();
    for (const line of String(r.stdout).split(/\r?\n/)) {
      if (!re.test(line) || !/LISTENING/i.test(line)) continue;
      const parts = line.trim().split(/\s+/);
      const pid = parseInt(parts[parts.length - 1], 10);
      if (pid > 0) pids.add(pid);
    }
    return [...pids];
  } catch {
    return [];
  }
}

export function describePid(pid) {
  try {
    if (process.platform === 'win32') {
      const r = spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 8000,
      });
      const m = String(r.stdout || '').match(/^"([^"]+)"/m);
      return m ? m[1] : '';
    }
    const r = spawnSync('ps', ['-p', String(pid), '-o', 'comm='], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 8000,
    });
    return String(r.stdout || '').trim();
  } catch {
    return '';
  }
}

export function portHint(port) {
  const pids = portOwnerPids(port);
  if (!pids.length) return '';
  return pids.map((p) => `PID ${p}${describePid(p) ? ` (${describePid(p)})` : ''}`).join(', ');
}

/** Detiene el server en ejecucion (si lo hay). Devuelve true si habia uno. */
export function stopRunningServer() {
  const rt = readRuntime();
  if (!rt || !pidAlive(rt.pid)) {
    clearRuntime();
    return false;
  }
  killPid(rt.pid);
  if (Array.isArray(rt.children)) {
    for (const c of rt.children) killPid(c);
  }
  clearRuntime();
  return true;
}

export function tailLines(file, n) {
  try {
    const lines = readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter((l) => l.trim() !== '');
    return lines.slice(-n).join('\n');
  } catch {
    return '';
  }
}

export { serverLogPath, bridgeLogPath };
