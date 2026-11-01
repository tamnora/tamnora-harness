// Regresion del login de la landing en un navegador de verdad.
//
// La landing se construye sobre elementos del DOM que pueden no existir (el
// boton de tema se quito del header): si un `getElementById` devuelve null y se
// usa sin guarda, el modulo entero se cae con un TypeError antes de registrar
// el handler del form y el login queda "muerto" (el submit nativo recarga la
// pagina y no pasa nada). Este test abre /landing con auth configurada, dispara
// el submit y exige que el handler llame a /api/auth/login, sin errores de
// consola.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findBrowserPath, captureScreenshot } from '../../core/src/browser/index.js';
import { setHome, ensureApp, writeApp, makeUser } from '../../core/src/index.js';
import { createTamnoraServer } from '../src/index.js';
import { fakeProvider } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());
const RUIDO = /favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i;

// Intercepta fetch para no depender del server aca y para que el submit no
// navegue a la consola a mitad del script. El listener en fase de captura solo
// cancela la accion por defecto (la recarga), no a los otros listeners.
const LOGIN = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const form = document.getElementById('login-form');
  const out = { form: Boolean(form), user: Boolean(document.getElementById('user')), password: Boolean(document.getElementById('password')), calls: [] };
  if (!form) return out;
  await wait(300);
  const realFetch = window.fetch;
  window.fetch = (url, opts) => {
    out.calls.push({ url: String(url), method: opts?.method || 'GET', body: opts?.body || '' });
    // 401 controlado: el handler responde con el toast y NO navega a la
    // consola, que romperia la captura a mitad del script.
    return Promise.resolve(new Response(JSON.stringify({ error: 'prueba' }), { status: 401, headers: { 'Content-Type': 'application/json' } }));
  };
  form.addEventListener('submit', (e) => e.preventDefault(), { capture: true });
  document.getElementById('user').value = 'admin';
  document.getElementById('password').value = 'secreto123';
  form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  await wait(300);
  window.fetch = realFetch;
  return out;
})()`;

test(
  'la landing loguea: el submit del form llama a /api/auth/login sin romperse',
  { skip: HAY_NAVEGADOR ? false : 'sin navegador headless', timeout: 90000 },
  async () => {
    const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-landing-'));
    setHome(cwd);
    const app = ensureApp();
    app.user = makeUser('admin', 'secreto123');
    writeApp(app);

    const instance = await createTamnoraServer({
      cwd,
      dbPath: path.join(cwd, 'tamnora.db'),
      loadMcp: false,
      resolveProvider: () => ({ provider: fakeProvider, config: {} }),
    });
    const info = await instance.listen({ port: 0 });
    try {
      const shot = await captureScreenshot(`${info.url}/landing`, {
        allowPrivate: true,
        width: 1280,
        height: 800,
        waitMs: 300,
        timeoutMs: 30000,
        preScript: LOGIN,
      });
      const result = shot.preScriptResult;
      assert.ok(result, 'el script de la landing no devolvio resultado');
      assert.ok(result.form && result.user && result.password, 'faltan el form o los inputs de login');

      const login = result.calls.find((c) => c.url.endsWith('/api/auth/login') && c.method === 'POST');
      assert.ok(login, `el submit del form no llamo a /api/auth/login (llamadas: ${JSON.stringify(result.calls)})`);
      const body = JSON.parse(login.body);
      assert.deepEqual(body, { username: 'admin', password: 'secreto123' });

      const reales = shot.consoleErrors.filter((e) => !RUIDO.test(e.text));
      assert.deepEqual(reales.map((e) => e.text), [], 'la landing tiro errores al cargar');
    } finally {
      await instance.close();
    }
  },
);
