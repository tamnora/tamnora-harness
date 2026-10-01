import { spawnSync } from 'node:child_process';

let utf8Ready = false;

/**
 * En Windows la consola suele arrancar en cp850/cp437 y los acentos y la ñ se
 * pierden. Cambia el code page a UTF-8 (65001) una sola vez, solo en TTY.
 */
export function ensureUtf8Console() {
  if (utf8Ready || process.platform !== 'win32') return;
  utf8Ready = true;
  if (!process.stdout.isTTY) return;
  try {
    spawnSync('chcp.com', ['65001'], { stdio: 'ignore', windowsHide: true });
  } catch {
    /* no pasa nada si no esta disponible */
  }
}
