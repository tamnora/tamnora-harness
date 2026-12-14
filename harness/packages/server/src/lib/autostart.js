// Arranque automatico del server, desde la consola.
//
// La logica vive en el CLI (`tamnora autostart install|remove`): aca solo se
// consulta el estado y se corre ese mismo comando, con la casa de este server
// para que el lanzador apunte a donde corresponde. `autostartPath` se importa
// del CLI en vez de copiarlo: es el mismo archivo que instala/borra.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { homeDir, packageRoot } from './core.js';
import { autostartPath, bridgeAutostartPath, remoteAccessEnabled } from '../../../cli/src/commands/autostart.js';

export function autostartStatus() {
  const target = autostartPath();
  const remoto = bridgeAutostartPath();
  return {
    installed: existsSync(target),
    path: target,
    platform: process.platform,
    // El lanzador tambien levanta el bridge si el acceso remoto esta habilitado
    // (`tunnel.provider`); `remotePath` es null en Windows, donde va en el mismo .vbs.
    remote: remoteAccessEnabled(),
    remotePath: remoto,
  };
}

/** Ruta del bin del CLI dentro del paquete instalado. */
export function cliBinPath() {
  const root = packageRoot();
  return root ? path.join(root, 'harness', 'packages', 'cli', 'bin', 'tamnora.mjs') : null;
}

/**
 * Corre `tamnora autostart <action> --home <casa>` y devuelve la salida.
 * `runner` es inyectable para los tests (no queremos tocar el Startup real).
 */
export function runAutostart(action, { runner = defaultRunner, home = homeDir() } = {}) {
  if (action !== 'install' && action !== 'remove') {
    return Promise.resolve({ ok: false, error: `accion desconocida: "${action}"` });
  }
  return runner(action, { home });
}

function defaultRunner(action, { home }) {
  const bin = cliBinPath();
  if (!bin || !existsSync(bin)) return Promise.resolve({ ok: false, error: 'no encontre el bin del CLI (tamnora.mjs)' });
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [bin, 'autostart', action, '--home', home], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const push = (chunk) => {
      output += chunk.toString();
    };
    child.stdout.on('data', push);
    child.stderr.on('data', push);
    child.on('error', (error) => resolve({ ok: false, error: String(error?.message ?? error) }));
    child.on('close', (code) => {
      const status = autostartStatus();
      const esperado = action === 'install' ? status.installed : !status.installed;
      resolve({
        ok: code === 0 && esperado,
        code,
        output: output.trim(),
        ...status,
        error: code === 0 && !esperado ? 'el cambio no se vio reflejado en el sistema' : undefined,
      });
    });
  });
}
