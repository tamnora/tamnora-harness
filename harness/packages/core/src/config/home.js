import { existsSync, mkdirSync, copyFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Casa de Tamnora: directorio global donde viven la configuracion de la app
 * (app.json), la base SQLite, los logs y los archivos de runtime del daemon.
 *
 * Orden de resolucion: override programatico (`setHome`) > `TAMNORA_HOME` >
 * directorio de datos del sistema. La base por defecto es por usuario (no por
 * proyecto) para que proveedores y claves sean unicos entre proyectos.
 */

export const DIR_NAME = '.tamnora';

let overrideHome = null;

export function setHome(dir) {
  overrideHome = dir ? path.resolve(dir) : null;
}

function appDataDir() {
  if (process.platform === 'win32') {
    return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support');
  }
  return process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
}

export function homeDir() {
  if (overrideHome) return overrideHome;
  if (process.env.TAMNORA_HOME) return path.resolve(process.env.TAMNORA_HOME);
  return path.join(appDataDir(), 'tamnora');
}

export function homePath(...parts) {
  return path.join(homeDir(), ...parts);
}

/** Carpeta de capturas del navegador (la sirve la consola y la usa Telegram). */
export function screenshotsDir() {
  return homePath('screenshots');
}

export function appConfigPath() {
  return homePath('app.json');
}
export function databaseFile() {
  return homePath('tamnora.db');
}
export function runtimePath() {
  return homePath('runtime.json');
}
export function pidPath() {
  return homePath('.tamnora.pid');
}
export function logsDir() {
  return homePath('logs');
}
export function serverLogPath() {
  return homePath('logs', 'server.log');
}
export function bridgeLogPath() {
  return homePath('logs', 'bridge.log');
}
export function bridgeStatePath() {
  return homePath('bridge.json');
}

export function ensureHome() {
  for (const dir of [homeDir(), logsDir()]) {
    try {
      mkdirSync(dir, { recursive: true });
    } catch {
      /* ya existe */
    }
  }
}

export function homeExists() {
  return existsSync(appConfigPath());
}

/**
 * Migra una base local legacy (`<cwd>/.tamnora/tamnora.db`) a la casa global,
 * una sola vez. Devuelve la ruta del archivo global.
 */
export function migrateLegacyDb(cwd = process.cwd()) {
  const target = databaseFile();
  if (existsSync(target)) return target;
  const legacy = path.join(cwd, DIR_NAME, 'tamnora.db');
  if (existsSync(legacy)) {
    try {
      ensureHome();
      copyFileSync(legacy, target);
    } catch {
      /* si falla, se arranca con una base nueva */
    }
  }
  return target;
}
