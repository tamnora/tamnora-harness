import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { DEFAULT_PROCESS_ALLOW, killPidTree, killPort } from './core.js';

const MAX_LOG_LINES = 400;
const MAX_ARGS = 32;
const MAX_ARG_LENGTH = 1000;
// Con `shell: true` (Windows y comando sin ruta) Node pega los args sin
// escapar: cualquier metacaracter del shell permitiria inyectar comandos.
const SAFE_SHELL_ARG = /^[^&|<>^%!"\r\n]+$/;

function normalizeArgs(args) {
  if (args === undefined || args === null) return [];
  if (!Array.isArray(args)) throw new Error('"args" debe ser una lista de strings.');
  if (args.length > MAX_ARGS) throw new Error(`Demasiados argumentos (máximo ${MAX_ARGS}).`);
  return args.map((arg) => {
    const value = String(arg);
    if (value.length > MAX_ARG_LENGTH) {
      throw new Error(`Un argumento supera los ${MAX_ARG_LENGTH} caracteres.`);
    }
    if (/[\0\r\n]/.test(value)) throw new Error('Argumento inválido.');
    return value;
  });
}

function killTree(child) {
  if (!child || child.killed) return;
  killPidTree(child.pid);
  try {
    child.kill('SIGTERM');
  } catch {
    /* ya murio */
  }
}

function view(record) {
  return {
    id: record.id,
    command: record.command,
    args: record.args,
    cwd: record.cwd,
    port: record.port,
    pid: record.pid,
    startedAt: record.startedAt,
    status: record.status,
    running: Boolean(record.child),
  };
}

/** Gestiona dev servers (procesos) con lista blanca de binarios. */
export function createProcManager({ allow } = {}) {
  const allowed = new Set(
    (Array.isArray(allow) && allow.length ? allow : DEFAULT_PROCESS_ALLOW).map((b) => String(b).toLowerCase())
  );
  const procs = new Map();

  function allows(bin) {
    const value = String(bin ?? '').trim();
    if (!value) return false;
    const base = path.basename(value).replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();
    return allowed.has(base) || allowed.has(value.toLowerCase());
  }

  function start({ cwd, command, args = [], port } = {}) {
    const bin = String(command ?? '').trim();
    if (!bin) throw new Error('Falta el comando.');
    if (!allows(bin)) {
      throw new Error(`Comando no permitido: ${bin}. Agregalo a processes.allow en tamnora.json.`);
    }
    const list = normalizeArgs(args);
    const wanted = port ? Number(port) : null;
    // Arrancar dos veces lo mismo pelea por el puerto y la segunda instancia muere
    // con "Port already in use": mejor decirlo antes de lanzarla.
    const running = [...procs.values()].filter((record) => record.child);
    if (wanted) {
      const clash = running.find((record) => record.port === wanted);
      if (clash) {
        throw new Error(
          `Ya hay un proceso corriendo en el puerto ${wanted} (${clash.command} ${clash.args.join(' ')}). Detenelo primero.`
        );
      }
    }
    const same = running.find(
      (record) =>
        record.cwd === cwd && record.command === bin && record.args.join('\u0000') === list.join('\u0000')
    );
    if (same) throw new Error(`Ese proceso ya está corriendo (${same.command} ${same.args.join(' ')}).`);
    const shell = process.platform === 'win32' && !path.isAbsolute(bin);
    if (shell) {
      const bad = list.find((arg) => !SAFE_SHELL_ARG.test(arg));
      if (bad !== undefined) {
        throw new Error(`Argumento no permitido con shell en Windows: "${bad}".`);
      }
    }
    // Con `shell: true` y array de args Node concatena sin escapar (warning
    // DEP0190): se manda un unico comando (los args ya pasaron SAFE_SHELL_ARG).
    const [cmd, cmdArgs] = shell ? [`${bin} ${list.join(' ')}`, []] : [bin, list];
    const child = spawn(cmd, cmdArgs, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      shell,
      detached: process.platform !== 'win32',
    });
    const id = randomUUID().slice(0, 8);
    const record = {
      id,
      command: bin,
      args: list,
      cwd,
      port: port ? Number(port) : null,
      pid: child.pid,
      startedAt: Date.now(),
      logs: [],
      status: 'running',
      child,
    };
    const push = (stream, data) => {
      record.logs.push({ t: Date.now(), stream, text: String(data) });
      while (record.logs.length > MAX_LOG_LINES) record.logs.shift();
    };
    child.stdout.on('data', (d) => push('out', d));
    child.stderr.on('data', (d) => push('err', d));
    child.on('error', (err) => {
      record.status = 'error';
      push('err', err.message);
      record.child = null;
    });
    child.on('exit', (code) => {
      // Un `stop()` explicito ya dejo el estado en 'stopped': el exit posterior
      // no lo puede convertir en error (`exit null`).
      if (record.status !== 'stopped') record.status = code === 0 ? 'exited' : `exit ${code}`;
      record.child = null;
    });
    procs.set(id, record);
    return view(record);
  }

  /**
   * Detiene el proceso y **libera su puerto**. Matar el arbol no alcanza: un dev
   * server con watcher (npm -> nodemon/tsx -> server) lanza el hijo real con
   * `detached`, y ese nieto queda escuchando aunque el padre muera. Como el
   * puerto lo declaro el usuario para este proceso, se libera explicitamente.
   * @returns {Promise<{ok:boolean, port:number|null, freed:number[]}>}
   */
  async function stop(id) {
    const record = procs.get(id);
    if (!record) return { ok: false, port: null, freed: [] };
    const port = record.port;
    const child = record.child;
    record.status = 'stopped';
    record.child = null;
    if (child) killTree(child);
    let freed = [];
    if (port) {
      const result = await killPort(port).catch(() => null);
      freed = result?.killed ?? [];
    }
    return { ok: true, port, freed };
  }

  /**
   * Saca de la lista un proceso que ya no corre. Las detenidas se acumulaban y
   * no habia forma de limpiarlas sin reiniciar el server.
   */
  function remove(id) {
    const record = procs.get(id);
    if (!record) return false;
    if (record.child) throw new Error('El proceso sigue corriendo: detenelo antes de quitarlo de la lista.');
    procs.delete(id);
    return true;
  }

  function list() {
    return [...procs.values()].map(view);
  }

  function logs(id, since = 0) {
    const record = procs.get(id);
    if (!record) return null;
    return { status: record.status, running: Boolean(record.child), logs: record.logs.slice(since) };
  }

  function close() {
    // Al cerrar el server no se tocan los puertos: solo se matan los hijos.
    for (const record of procs.values()) if (record.child) killTree(record.child);
    procs.clear();
  }

  return { start, stop, remove, list, logs, close, allows, allowed: [...allowed] };
}
