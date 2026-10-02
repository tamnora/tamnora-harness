import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { DEFAULT_PROCESS_ALLOW } from './core.js';

const MAX_LOG_LINES = 400;

function killTree(child) {
  if (!child || child.killed) return;
  const pid = child.pid;
  try {
    if (process.platform === 'win32' && pid) {
      spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
    } else {
      if (pid) {
        try {
          process.kill(-pid, 'SIGTERM');
        } catch {
          /* sin grupo */
        }
      }
      try {
        child.kill('SIGTERM');
      } catch {
        /* ya murio */
      }
    }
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

  function start({ cwd, command, args = [], port } = {}) {
    const bin = String(command ?? '').trim();
    if (!bin) throw new Error('Falta el comando.');
    const base = path.basename(bin).replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();
    if (!allowed.has(base) && !allowed.has(bin.toLowerCase())) {
      throw new Error(`Comando no permitido: ${bin}. Agregalo a processes.allow en tamnora.json.`);
    }
    const child = spawn(bin, args.map(String), {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      shell: process.platform === 'win32' && !path.isAbsolute(bin),
      detached: process.platform !== 'win32',
    });
    const id = randomUUID().slice(0, 8);
    const record = {
      id,
      command: bin,
      args: args.map(String),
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
      record.status = code === 0 ? 'exited' : `exit ${code}`;
      record.child = null;
    });
    procs.set(id, record);
    return view(record);
  }

  function stop(id) {
    const record = procs.get(id);
    if (!record) return false;
    if (record.child) killTree(record.child);
    record.status = 'stopped';
    record.child = null;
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
    for (const record of procs.values()) if (record.child) killTree(record.child);
    procs.clear();
  }

  return { start, stop, list, logs, close, allowed: [...allowed] };
}
