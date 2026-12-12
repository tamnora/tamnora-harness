// La consola de "!" vive en un panel a la izquierda y no ensucia el chat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureScreenshot, findBrowserPath } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());

const CORRER = `(async () => {
  const core = await import('/core.js');
  const health = await (await fetch('/api/health')).json();
  core.state.cwd = health.cwd;
  const chat = await import('/chat.js');
  await chat.runShell('echo hola-consola');
  const panel = document.getElementById('shell-console');
  const out = document.querySelector('.shell-entry-out');
  const add = document.querySelector('.shell-entry-actions .btn');
  return {
    abierta: !panel.hidden,
    entradas: document.querySelectorAll('.shell-entry').length,
    salida: out ? out.textContent : null,
    agregarHabilitado: Boolean(add && !add.disabled),
    cwd: document.getElementById('shell-cwd').textContent,
  };
})()`;

test(
  'la consola de "!" abre el panel, corre el comando y deja agregarlo al chat',
  { skip: HAY_NAVEGADOR ? false : 'sin navegador headless', timeout: 60000 },
  async () => {
    const { instance, base } = await startServer();
    try {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 1280,
        height: 800,
        waitMs: 300,
        timeoutMs: 30000,
        preScript: CORRER,
      });
      const r = shot.preScriptResult;
      assert.ok(r, 'el script no devolvio resultado');
      assert.equal(r.abierta, true);
      assert.equal(r.entradas, 1);
      assert.match(r.salida ?? '', /hola-consola/);
      assert.equal(r.agregarHabilitado, true);
      assert.ok(r.cwd && r.cwd !== 'sin carpeta', r.cwd);

      const ruido = /favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i;
      const reales = shot.consoleErrors.filter((e) => !ruido.test(e.text ?? ''));
      assert.deepEqual(reales.map((e) => e.text), [], 'errores de consola al abrir la consola');
    } finally {
      await instance.close();
    }
  }
);
