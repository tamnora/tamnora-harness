// Chequeo de version nueva contra el registro npm. Cacheado a proposito: el
// banner de la consola pregunta seguido y no queremos pegarle a npm en cada
// request. Un fallo de red no rompe: se devuelve `updateAvailable:false`.

import { spawn } from 'node:child_process';
import path from 'node:path';
import {
  ROOT_PACKAGE_NAME,
  readPackageVersion,
  compareVersions,
  fetchLatestVersion,
  packageRoot,
  homeDir,
} from './core.js';

const CACHE_MS = 10 * 60 * 1000;

let cache = { at: 0, latest: '' };

/** Limpia la cache (tests). */
export function clearUpdateCache() {
  cache = { at: 0, latest: '' };
}

/**
 * @returns {{current:string, latest:string, updateAvailable:boolean, checkedAt:string|null, error?:string}}
 */
export async function checkUpdate({ force = false, current = readPackageVersion(), fetchImpl } = {}) {
  const now = Date.now();
  const fresh = cache.latest && now - cache.at < CACHE_MS;
  if (!force && fresh) {
    return {
      current,
      latest: cache.latest,
      updateAvailable: compareVersions(cache.latest, current) > 0,
      checkedAt: new Date(cache.at).toISOString(),
    };
  }

  try {
    const latest = await fetchLatestVersion({ pkg: ROOT_PACKAGE_NAME, ...(fetchImpl ? { fetchImpl } : {}) });
    cache = { at: now, latest };
    return {
      current,
      latest,
      updateAvailable: compareVersions(latest, current) > 0,
      checkedAt: new Date(now).toISOString(),
    };
  } catch (error) {
    return {
      current,
      latest: '',
      updateAvailable: false,
      checkedAt: null,
      error: String(error?.message ?? error),
    };
  }
}

/**
 * Lanza el script detached que espera la muerte de este server, instala la
 * version nueva y lo vuelve a levantar. Devolver rapido es el punto: el server
 * tiene que soltar los archivos (Windows) antes de que npm los reemplace.
 */
export function spawnSelfUpdate({ pid = process.pid, port, host, cwd, target, home } = {}) {
  const root = packageRoot();
  if (!root) return { ok: false, error: 'no encontre el paquete del harness' };
  const script = path.join(root, 'harness', 'scripts', 'self-update.mjs');
  const args = [script, '--pid', String(pid)];
  if (port) args.push('--port', String(port));
  if (host) args.push('--host', String(host));
  if (cwd) args.push('--cwd', String(cwd));
  if (target) args.push('--target', String(target));
  args.push('--home', home || homeDir());
  try {
    const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    return { ok: true, pid: child.pid };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) };
  }
}
