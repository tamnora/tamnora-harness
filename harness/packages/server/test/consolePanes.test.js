// Regresion del bug del 2026-12-07: en movil, al arrancar con pestañas
// persistidas, la consola mostraba la bienvenida y la sesion LADO A LADO,
// partiendo la pantalla al medio con el texto cortado.
//
// La causa: un panel nacia VISIBLE y dependia de que `activateSession` llegara a
// ocultar el resto. Si una request se colgaba (4G) el arranque no terminaba y
// quedaban dos paneles visibles. El invariante que se fija aca: en `#panes`
// nunca hay mas de un panel visible.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findBrowserPath, captureScreenshot } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());
const RUIDO = /favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i;

const MEDIR = `() => {
  const visible = (node) => {
    const box = node.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && !node.hidden;
  };
  const panes = [...document.querySelectorAll('#panes > .messages')];
  return {
    total: panes.length,
    visibles: panes.filter(visible).map((p) => Math.round(p.getBoundingClientRect().width)),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
}`;

// El camino que rompia: registrar paneles sin llegar a activarlos (equivale a
// que el arranque se corte por una request colgada).
const REGISTRAR_SIN_ACTIVAR = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  let error = null;
  try {
    const mod = await import('/sessions.js');
    mod.registerSession({ id: 'regresion-1', title: 'regresion 1', cwd: '' }, []);
    mod.registerSession({ id: 'regresion-2', title: 'regresion 2', cwd: '' }, []);
  } catch (e) {
    error = String(e && e.message ? e.message : e);
  }
  // Esperar a que los paneles esten en el DOM antes de medir.
  for (let i = 0; i < 50; i++) {
    if (document.querySelectorAll('#panes > .messages').length >= 3) break;
    await wait(100);
  }
  const out = (${MEDIR})();
  out.error = error;
  return out;
})()`;

// El camino normal: abrir una sesion desde el sidebar.
const ABRIR_SESION = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 40; i++) {
    if (document.querySelector('.session-item')) break;
    await wait(100);
  }
  document.querySelector('.group-head')?.click();
  await wait(200);
  document.querySelector('.session-item')?.click();
  await wait(900);
  const blank = document.getElementById('messages');
  const out = (${MEDIR})();
  out.blankHidden = blank.hidden;
  return out;
})()`;

for (const [label, width, height] of [['movil', 390, 844], ['escritorio', 1280, 800]]) {
  test(
    `consola (${label}): un panel nace oculto y solo hay uno visible`,
    { skip: HAY_NAVEGADOR ? false : 'sin navegador headless', timeout: 90000 },
    async () => {
      const { instance, base } = await startServer();
      try {
        const shot = await captureScreenshot(base, {
          allowPrivate: true,
          width,
          height,
          waitMs: 300,
          timeoutMs: 30000,
          preScript: REGISTRAR_SIN_ACTIVAR,
        });
        const r = shot.preScriptResult;
        assert.ok(r, 'el recorrido no devolvio resultado');
        assert.equal(r.error, null, `el import de /sessions.js fallo: ${r.error}`);
        assert.equal(r.total, 3, 'deberian existir la bienvenida y los dos paneles registrados');
        assert.equal(r.visibles.length, 1, `habia ${r.visibles.length} paneles visibles a la vez: ${JSON.stringify(r.visibles)}`);
        assert.equal(r.overflow, 0, `scroll horizontal de ${r.overflow}px`);

        const reales = shot.consoleErrors.filter((e) => !RUIDO.test(e.text));
        assert.deepEqual(reales.map((e) => e.text), [], 'errores de consola');
      } finally {
        await instance.close();
      }
    },
  );
}

test(
  'consola (movil): abrir una sesion deja un solo panel a lo ancho',
  { skip: HAY_NAVEGADOR ? false : 'sin navegador headless', timeout: 90000 },
  async () => {
    const { instance, base } = await startServer();
    try {
      const id = instance.store.createSession({ title: 'con historial', provider: 'p', model: 'm', cwd: process.cwd() });
      instance.store.addMessage(id, { role: 'user', content: 'hola' });
      instance.store.addMessage(id, { role: 'assistant', content: 'respuesta' });

      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 390,
        height: 844,
        waitMs: 300,
        timeoutMs: 30000,
        preScript: ABRIR_SESION,
      });
      const r = shot.preScriptResult;
      assert.ok(r, 'el recorrido no devolvio resultado');
      assert.equal(r.visibles.length, 1, `habia ${r.visibles.length} paneles visibles: ${JSON.stringify(r.visibles)}`);
      assert.equal(r.visibles[0], 390, 'el panel visible tiene que ocupar el ancho completo');
      assert.equal(r.blankHidden, true, 'la bienvenida tiene que quedar oculta');
      assert.equal(r.overflow, 0, `scroll horizontal de ${r.overflow}px`);
    } finally {
      await instance.close();
    }
  },
);
