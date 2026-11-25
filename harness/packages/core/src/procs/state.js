/**
 * Estado visible de un dev server para la pestaña procs. Es la unica fuente de
 * la verdad para el color de la tarjeta:
 *
 * - `starting`: el proceso vive pero el puerto todavia no acepta conexiones.
 * - `ready`: el proceso vive y el puerto escucha en 127.0.0.1 (o no declara
 *   puerto, asi que no hay nada que esperar).
 * - `stopped`: no corre (terminado o detenido por el usuario).
 * - `failed`: murio con error.
 *
 * `listening` lo aporta el llamador con `probeLocalPort`; aca no se toca la red.
 */
export const PROC_STATES = ['starting', 'ready', 'stopped', 'failed'];

export function procState({ running, status, port, listening } = {}) {
  if (!running) {
    const value = String(status ?? '');
    // `exit null` es un proceso al que mataron (senal), no un error de codigo.
    const code = value.match(/^exit (-?\d+)$/);
    const failed = value === 'error' || (code !== null && Number(code[1]) !== 0);
    return failed ? 'failed' : 'stopped';
  }
  if (!port) return 'ready';
  return listening ? 'ready' : 'starting';
}
