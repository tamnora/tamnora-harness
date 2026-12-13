// Reiniciar y apagar la maquina desde la consola.
//
// El comando se arma aparte (`powerCommand`, puro) para poder testearlo sin
// apagar nada. En Windows va con `/t 5`: la respuesta HTTP alcanza a salir antes
// de que el sistema se vaya, y esos segundos se pueden cancelar con
// `shutdown /a` si fue un error.
import { spawn } from 'node:child_process';

export const POWER_ACTIONS = ['shutdown', 'restart'];

/** `{ command, args }` para la accion, o null si no existe. */
export function powerCommand(action, platform = process.platform) {
  const apagar = action === 'shutdown';
  if (!apagar && action !== 'restart') return null;
  if (platform === 'win32') return { command: 'shutdown', args: [apagar ? '/s' : '/r', '/t', '5'] };
  if (platform === 'darwin') {
    return {
      command: 'osascript',
      args: ['-e', `tell app "System Events" to ${apagar ? 'shut down' : 'restart'}`],
    };
  }
  return { command: 'shutdown', args: [apagar ? '-h' : '-r', 'now'] };
}

/** Lanza el comando detached. Devuelve `{ ok, pid, command }` o `{ ok:false, error }`. */
export function spawnPower({ action, platform = process.platform } = {}) {
  const cmd = powerCommand(action, platform);
  if (!cmd) return { ok: false, error: `accion desconocida: "${action}"` };
  try {
    const child = spawn(cmd.command, cmd.args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    return { ok: true, pid: child.pid, command: [cmd.command, ...cmd.args].join(' ') };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) };
  }
}
