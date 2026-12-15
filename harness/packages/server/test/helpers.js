import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTamnoraServer } from '../src/index.js';
import { findBrowserPath } from '../../core/src/browser/index.js';
import { setHome } from '../../core/src/index.js';

/**
 * Si los tests que abren Chrome corren. Levantar el navegador es la mitad del
 * tiempo de la suite (~6 min): en el loop de desarrollo se saltean con
 * `TAMNORA_TEST_SIN_NAVEGADOR=1 pnpm test`. `pnpm test` a secas y la release los
 * corren siempre.
 */
const HAY_NAVEGADOR = Boolean(findBrowserPath()) && !process.env.TAMNORA_TEST_SIN_NAVEGADOR;

/** Por que se saltea un test de navegador (va como motivo del `skip`). */
const SIN_NAVEGADOR = process.env.TAMNORA_TEST_SIN_NAVEGADOR
  ? 'TAMNORA_TEST_SIN_NAVEGADOR=1'
  : 'sin navegador headless';

const fakeProvider = {
  id: 'fake',
  async streamChat(_config, { onEvent }) {
    onEvent?.({ type: 'text', delta: 'hola', full: 'hola' });
    return { content: 'hola', reasoning: '', toolCalls: [] };
  },
};

async function startServer(overrides = {}) {
  const cwd = overrides.cwd ?? (await mkdtemp(path.join(tmpdir(), 'tamnora-srv-')));
  setHome(cwd);
  const instance = await createTamnoraServer({
    cwd,
    dbPath: path.join(cwd, 'tamnora.db'),
    loadMcp: false,
    resolveProvider: () => ({ provider: fakeProvider, config: {} }),
    ...overrides,
  });
  const info = await instance.listen({ port: 0 });
  return { instance, base: info.url };
}

const HAS_GIT = (() => {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

function gitInit(root) {
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['config', 'user.email', 'test@tamnora.dev'], { cwd: root });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: root });
}

async function readSse(url, options, until, timeoutMs = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const frames = [];
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        let event = null;
        let data = '';
        for (const line of frame.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) data += line.slice(5).trim();
        }
        if (!event) continue;
        const parsed = data ? JSON.parse(data) : {};
        frames.push({ event, data: parsed });
        if (until(parsed, event)) return frames;
      }
    }
  } catch (error) {
    if (error?.name !== 'AbortError') throw error;
  } finally {
    clearTimeout(timer);
  }
  return frames;
}

/**
 * Espera una condicion (no un tiempo fijo): los procesos y los servicios tardan
 * lo que tardan, y una espera fija solo hace flaky al test cuando la maquina
 * esta cargada.
 */
async function waitFor(cond, timeoutMs = 5000, stepMs = 50) {
  const start = Date.now();
  for (;;) {
    if (await cond()) return true;
    if (Date.now() - start >= timeoutMs) return false;
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }
}

async function waitIdle(base, id, attempts = 60) {
  for (let i = 0; i < attempts; i += 1) {
    const detail = await (await fetch(`${base}/api/sessions/${id}`)).json();
    if (!detail.running) return true;
    await fetch(`${base}/api/sessions/${id}/stop`, { method: 'POST' }).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

async function readEvents(res, onFrame) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let done = false;
  while (!done) {
    const { value } = await reader.read();
    if (!value) break;
    buffer += decoder.decode(value, { stream: true });
    if (onFrame) await onFrame(buffer);
    if (buffer.includes('event: done')) done = true;
  }
  return buffer;
}

export { fakeProvider, startServer, HAS_GIT, gitInit, readSse, waitFor, waitIdle, readEvents, HAY_NAVEGADOR, SIN_NAVEGADOR };
