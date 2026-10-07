import { spawn } from 'node:child_process';

/** True si el proceso con ese pid esta vivo. */
export function pidAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Mata un proceso y su arbol de hijos (taskkill /T en Windows; grupo + SIGTERM en POSIX). */
export function killPidTree(pid) {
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
