// Nombre visible de la app: el del icono que se instala como PWA y el del
// dialogo de instalacion. Vive en `app.json` -> `appName`; si esta vacio cae al
// nombre de la PC, asi dos instalaciones (dos PCs) no quedan con el mismo nombre
// en el mismo telefono.

import os from 'node:os';

const MAX_LEN = 60;

/** Nombre de la maquina, sin dominio ni espacios sobrantes. */
export function machineName(hostname = os.hostname()) {
  const label = String(hostname ?? '').trim().split('.')[0];
  return label || 'Tamnora';
}

export function sanitizeAppName(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_LEN);
}

/**
 * `name` es el nombre largo (manifest y dialogo de instalacion) y `shortName` la
 * etiqueta del icono: el launcher de Android la corta enseguida, por eso el
 * default no le pone "Tamnora" adelante.
 */
export function resolveAppName(app, hostname = os.hostname()) {
  const machine = machineName(hostname);
  const custom = sanitizeAppName(app?.appName);
  if (custom) return { name: custom, shortName: custom };
  return { name: `Tamnora Harness · ${machine}`, shortName: machine };
}
