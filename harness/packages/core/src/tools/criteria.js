// Ejecuta un criterio de aceptacion y devuelve el resultado crudo que despues
// evalua `agent/objective.js`. `run` es un comando en el workspace (mismo spawn y
// mismo scrub de entorno que la tool bash); `url` es un GET.

import { spawn } from 'node:child_process';
import { scrubEnv } from '../redact.js';

const MAX_OUTPUT = 20_000;

function runCommand(criterion, { root, signal }) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ error: 'cancelado por el usuario' });
      return;
    }
    let child;
    try {
      child = spawn(criterion.run, { cwd: root, shell: true, windowsHide: true, env: scrubEnv(process.env) });
    } catch (err) {
      resolve({ error: err.message });
      return;
    }

    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer = null;
    const append = (chunk, to) => {
      const room = MAX_OUTPUT - to.length;
      if (room > 0) to += chunk.toString().slice(0, room);
      return to;
    };

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };
    const onAbort = () => {
      child.kill('SIGKILL');
      finish({ error: 'cancelado por el usuario', stdout, stderr });
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish({ error: `timeout tras ${Math.round(criterion.timeoutMs / 1000)} s`, stdout, stderr });
    }, criterion.timeoutMs);

    child.stdout?.on('data', (chunk) => {
      stdout = append(chunk, stdout);
    });
    child.stderr?.on('data', (chunk) => {
      stderr = append(chunk, stderr);
    });
    child.on('error', (err) => finish({ error: err.message, stdout, stderr }));
    child.on('close', (code) => finish({ exitCode: code, stdout, stderr }));
  });
}

/**
 * GET del criterio. A diferencia de `fetch_url` NO bloquea hosts privados: la
 * verificacion tipica es `http://127.0.0.1:4517/api/health` de un dev server
 * local, y bloquear loopback dejaria el criterio mas util inutilizable. El
 * criterio lo declara el usuario y el agente ya puede correr comandos ahi.
 */
async function checkUrl(criterion, { signal }) {
  if (signal?.aborted) return { error: 'cancelado por el usuario' };
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), criterion.timeoutMs);
  try {
    const response = await fetch(criterion.url, { signal: controller.signal, redirect: 'follow' });
    let stdout = '';
    try {
      stdout = (await response.text()).slice(0, MAX_OUTPUT);
    } catch {
      // el status ya alcanza: el cuerpo es solo para expectativas de `stdout`
    }
    return { status: response.status, stdout };
  } catch (err) {
    const timeout = controller.signal.aborted && !signal?.aborted;
    return { error: timeout ? `timeout tras ${Math.round(criterion.timeoutMs / 1000)} s` : err?.message ?? String(err) };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/** @returns {Promise<{exitCode?:number,status?:number,stdout?:string,stderr?:string,error?:string}>} */
export function runCriterion(criterion, { root = process.cwd(), signal } = {}) {
  if (!criterion || typeof criterion !== 'object') return Promise.resolve({ error: 'criterio invalido' });
  if (criterion.kind === 'url') return checkUrl(criterion, { signal });
  if (!criterion.run) return Promise.resolve({ error: 'el criterio no tiene comando' });
  return runCommand(criterion, { root, signal });
}
