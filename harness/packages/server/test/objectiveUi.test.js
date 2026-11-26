// La UI del objetivo (chip del composer + formulario) manejada en un navegador de
// verdad. Sin esto, un handler roto o un diálogo que no cierra solo se descubre
// usándolo. Se saltea si no hay Chrome/Edge/Chromium.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findBrowserPath, captureScreenshot } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());

const GUION = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};
  await wait(600);
  const pill = document.getElementById('objective-pill');
  const menu = document.getElementById('mode-menu');
  const select = document.getElementById('mode');

  out.ocultoEnBuild = pill.hidden;

  // Cambiar a Autónomo por el mismo camino que el usuario (el <select>), que es
  // lo que dispara setMode + renderModePill.
  select.value = 'autonomo';
  select.dispatchEvent(new Event('change'));
  await wait(400);
  out.visibleEnAutonomo = !pill.hidden;
  out.etiquetaInicial = document.getElementById('objective-pill-label').textContent;
  out.itemEnMenu = Boolean(menu && menu.querySelector('[data-kind="autonomo"]'));

  pill.click();
  await wait(300);
  const dialog = document.querySelector('dialog.objective-modal');
  out.dialogoAbierto = Boolean(dialog && dialog.open);
  if (dialog) {
    out.filas = dialog.querySelectorAll('.objective-row').length;
    const guardar = [...dialog.querySelectorAll('button')].find((b) => b.textContent.includes('guardar'));
    // Guardar vacío no debe cerrar el diálogo.
    guardar.click();
    await wait(150);
    out.sigueAbiertoTrasVacio = dialog.open;

    const goal = dialog.querySelector('.objective-form input[aria-label="objetivo"]');
    const row = dialog.querySelector('.objective-row');
    const kind = row.querySelector('.objective-kind');
    const value = row.querySelector('.objective-value');
    kind.value = 'url';
    kind.dispatchEvent(new Event('change'));
    value.value = 'http://127.0.0.1:4517/api/health';
    goal.value = 'el server responde';
    guardar.click();
    await wait(400);
    out.cerroAlGuardar = !document.querySelector('dialog.objective-modal');
    out.etiquetaTrasGuardar = document.getElementById('objective-pill-label').textContent;
    out.tooltip = pill.title;

    // Desborde horizontal con el diálogo abierto, en el ancho que toque.
    out.ancho = window.innerWidth;
  }

  // Reabrir para medir el formulario (ya con datos).
  pill.click();
  await wait(300);
  const again = document.querySelector('dialog.objective-modal');
  if (again) {
    out.desbordeDialogo = Math.max(0, again.scrollWidth - again.clientWidth);
    const box = again.getBoundingClientRect();
    out.dentroDePantalla = box.left >= -1 && box.right <= window.innerWidth + 1;
    out.botonQuitar = [...again.querySelectorAll('button')].some((b) => b.textContent.includes('quitar objetivo'));
    out.quitarVisible = (() => {
      const node = [...again.querySelectorAll('button')].find((b) => b.textContent.includes('quitar objetivo'));
      if (!node) return false;
      const r = node.getBoundingClientRect();
      return r.width >= 28 && r.height >= 28;
    })();
    again.querySelector('button')?.click();
  }
  return out;
})()`;

async function runScript(width) {
  const { instance, base } = await startServer();
  try {
    const shot = await captureScreenshot(base, { preScript: GUION, waitMs: 400, width, height: 800, allowPrivate: true });
    const errores = shot.consoleErrors
      .map((e) => e?.text ?? e?.message ?? String(e))
      .filter((texto) => !/favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i.test(texto));
    return { resultado: shot.preScriptResult, errores };
  } finally {
    await instance.close();
  }
}

test('el chip de objetivo aparece en Autónomo y el formulario guarda', { skip: HAY_NAVEGADOR ? false : 'sin navegador headless' }, async () => {
  const { resultado, errores } = await runScript(1280);
  assert.deepEqual(errores, [], 'la consola tiró errores al usar el objetivo');
  assert.equal(resultado.ocultoEnBuild, true, 'en Build sin objetivo el chip no molesta');
  assert.equal(resultado.visibleEnAutonomo, true, 'en Autónomo el chip se muestra');
  assert.equal(resultado.etiquetaInicial, 'sin objetivo');
  assert.equal(resultado.itemEnMenu, true, 'el modo Autónomo está en el menú del pill');
  assert.equal(resultado.dialogoAbierto, true, 'el chip abre el formulario');
  assert.equal(resultado.filas, 1, 'arranca con una fila de criterio');
  assert.equal(resultado.sigueAbiertoTrasVacio, true, 'guardar vacío no cierra el diálogo');
  assert.equal(resultado.cerroAlGuardar, true, 'guardar con datos cierra');
  assert.equal(resultado.etiquetaTrasGuardar, '1 criterio', 'el chip resume el objetivo guardado');
  assert.match(resultado.tooltip, /el server responde/);
  assert.equal(resultado.desbordeDialogo, 0, 'el formulario no desborda');
  assert.equal(resultado.dentroDePantalla, true, 'el formulario entra en pantalla');
  assert.equal(resultado.botonQuitar, true, 'con objetivo guardado se puede quitar');
  assert.equal(resultado.quitarVisible, true, 'el botón de quitar es tocable (>= 28 px)');
});

test('el formulario del objetivo entra en un móvil angosto', { skip: HAY_NAVEGADOR ? false : 'sin navegador headless' }, async () => {
  const { resultado, errores } = await runScript(390);
  assert.deepEqual(errores, []);
  assert.equal(resultado.desbordeDialogo, 0, 'sin scroll horizontal en 390 px');
  assert.equal(resultado.dentroDePantalla, true);
  assert.equal(resultado.cerroAlGuardar, true);
});
