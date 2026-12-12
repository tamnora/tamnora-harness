// Servidor estático bajo demanda (`/static-server`): arma el comando de cada
// runtime y resuelve el puerto con el fallback 8000 → 8080. Puro para testear.

import { staticServerChip } from './core.js';

export const STATIC_RUNTIMES = ['node', 'python', 'python3', 'php'];

export const STATIC_PORT = 8000;
export const STATIC_PORT_FALLBACK = 8080;

export const RUNTIME_LABELS = {
  node: 'NodeJS (incluido)',
  python: 'Python',
  python3: 'Python 3',
  php: 'PHP',
};

/** Comando + args + cwd para servir `dir` en `port` con el runtime pedido. */
export function staticServerSpec(runtime, dir, port) {
  const kind = String(runtime ?? 'node').toLowerCase();
  if (!STATIC_RUNTIMES.includes(kind)) {
    throw new Error(`Runtime no soportado: "${runtime}". Usá node, python, python3 o php.`);
  }
  if (kind === 'node') {
    // Servidor propio (scripts/static-server.mjs): sin dependencias ni red.
    return staticServerChip(dir, { port, label: `sitio estático (${port})` });
  }
  // Python bindea 0.0.0.0 por defecto: acotarlo a loopback igual que Node y PHP.
  const args =
    kind === 'php'
      ? ['-S', `127.0.0.1:${port}`, '-t', '.']
      : ['-m', 'http.server', '--bind', '127.0.0.1', String(port)];
  return { command: kind, args, cwd: dir, port };
}

/**
 * Puerto efectivo: el pedido si vino, o 8000 y después 8080 si están libres.
 * Si `probe` falla (no se puede verificar) se asume libre y el arranque dirá.
 */
export async function resolveStaticPort({ requested, probe, fallback = [STATIC_PORT, STATIC_PORT_FALLBACK] }) {
  if (requested) return requested;
  for (const port of fallback) {
    const info = await probe(port).catch(() => null);
    if (!info || !info.listening) return port;
  }
  const error = new Error(`Los puertos ${fallback.join(' y ')} están ocupados: elegí otro.`);
  error.status = 409;
  throw error;
}
