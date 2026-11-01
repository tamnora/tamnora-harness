// Lanza el script detached que espera la muerte de este server y lo relanza con
// el mismo comando con que arranco. Devolver rapido es el punto: el server tiene
// que soltar el puerto antes de que el nuevo intente entrar.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { packageRoot, homeDir } from './core.js';

export function spawnRestart({ pid = process.pid, argv = process.argv.slice(1), home } = {}) {
  const root = packageRoot();
  if (!root) return { ok: false, error: 'no encontre el paquete del harness' };
  const script = path.join(root, 'harness', 'scripts', 'restart.mjs');
  const args = [script, '--pid', String(pid), '--argv', JSON.stringify(argv), '--home', home || homeDir()];
  try {
    const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    return { ok: true, pid: child.pid };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) };
  }
}
