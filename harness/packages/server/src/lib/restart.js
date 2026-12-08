// Lanza el script detached que espera la muerte de este server y lo relanza con
// el mismo comando con que arranco, salvo los flags que abren el navegador.
// Devolver rapido es el punto: el server tiene que soltar el puerto antes de que
// el nuevo intente entrar.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { packageRoot, homeDir } from './core.js';

// `--web` abre la consola al quedar escuchando. Heredarlo en el reinicio hacia
// que cada /server-reload abriera una pestaña nueva: reiniciar no es arrancar, y
// abrir el navegador es una decision explicita del arranque.
const OPEN_FLAGS = new Set(['--web', '--open']);

/** Saca del argv los flags que abren el navegador (el reinicio no los repite). */
export function restartArgv(argv = []) {
  return argv.filter((arg) => {
    const value = String(arg ?? '');
    if (OPEN_FLAGS.has(value)) return false;
    return !/^--(web|open)=/.test(value);
  });
}

export function spawnRestart({ pid = process.pid, argv = process.argv.slice(1), home } = {}) {
  const root = packageRoot();
  if (!root) return { ok: false, error: 'no encontre el paquete del harness' };
  const script = path.join(root, 'harness', 'scripts', 'restart.mjs');
  // Se sanea aca tambien: el relanzador no debe abrir el navegador ni aunque un
  // llamador pase el argv crudo del proceso.
  const relaunch = restartArgv(argv);
  const args = [script, '--pid', String(pid), '--argv', JSON.stringify(relaunch), '--home', home || homeDir()];
  try {
    const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    return { ok: true, pid: child.pid };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) };
  }
}
