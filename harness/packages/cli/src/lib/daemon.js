import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import {
  runtimePath,
  pidPath,
  bridgeLogPath,
  serverLogPath,
} from '../../../core/src/index.js';

/** Mata un proceso y su arbol de hijos (taskkill en Windows; grupo en POSIX). */
export function killPid(pid) {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
    } else {
      try {
        process.kill(-pid, 'SIGTERM');
      } catch {
        /* sin grupo propio */
      }
      try {
        process.kill(pid, 'SIGTERM');
      } catch {
        /* ya no esta */
      }
    }
  } catch {
    /* ya no esta */
  }
}

export function pidAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function readRuntime() {
  try {
    return JSON.parse(readFileSync(runtimePath(), 'utf8'));
  } catch {
    return null;
  }
}

export function writeRuntime(data) {
  try {
    writeFileSync(runtimePath(), `${JSON.stringify(data, null, 2)}\n`);
  } catch {
    /* sin runtime no detenemos nada */
  }
}

export function clearRuntime() {
  for (const file of [runtimePath(), pidPath()]) {
    try {
      unlinkSync(file);
    } catch {
      /* nada */
    }
  }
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
