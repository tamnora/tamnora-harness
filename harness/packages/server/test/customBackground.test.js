// Fondo propio por esquema: se elige en Apariencia, se aplica en vivo, se
// deriva en superficies del tema y se guarda en app.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureScreenshot, findBrowserPath } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());

const CAMBIAR_FONDO = `(async () => {
  const chrome = await import('/chrome.js');
  const root = document.documentElement;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // boot() aplica la apariencia del server al final: hay que esperarlo, si no
  // el fetch de /api/settings pisa el color elegido por el test.
  const booteado = async () => {
    for (let i = 0; i < 200; i += 1) {
      if (root.dataset.boot === 'ok') return true;
      await wait(50);
    }
    return false;
  };
  const pick = (id, value) => {
    const input = document.getElementById(id);
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const stored = () => JSON.parse(localStorage.getItem('tamnora-console-appearance'));
  const snapshot = async () => ({
    bg: getComputedStyle(root).getPropertyValue('--bg').trim(),
    panel: getComputedStyle(root).getPropertyValue('--panel').trim(),
    inlineText: root.style.getPropertyValue('--text').trim(),
    bodyBg: getComputedStyle(document.body).backgroundColor,
    meta: document.querySelector('meta[name="theme-color"]').content,
    bgLight: stored().bgLight,
    bgDark: stored().bgDark,
    bgCss: stored().bgCss,
    claroHabilitado: !document.getElementById('apariencia-bg-light-clear').disabled,
    msg: document.getElementById('apariencia-bg-msg').textContent,
  });

  const listo = await booteado();
  chrome.openSettingsPanel('apariencia');
  pick('apariencia-bg-light', '#dfe8ff');
  await wait(350);
  const claro = await snapshot();

  document.getElementById('apariencia-bg-light-clear').click();
  await wait(350);
  const sinFondo = await snapshot();

  document.querySelector('#apariencia-themes [data-theme-pick="dark"]').click();
  pick('apariencia-bg-dark', '#101820');
  await wait(350);
  const oscuro = await snapshot();

  document.querySelector('#apariencia-themes [data-theme-pick="paper"]').click();
  await wait(350);
  const vueltaAlTema = await snapshot();

  const settings = (await (await fetch('/api/settings')).json()).settings.appearance;
  return { listo, claro, sinFondo, oscuro, vueltaAlTema, settings };
})()`;

test(
  'el fondo personalizado se aplica por esquema, deriva las superficies y se guarda',
  { skip: HAY_NAVEGADOR ? false : 'sin navegador headless', timeout: 90000 },
  async () => {
    const { instance, base } = await startServer();
    try {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 1280,
        height: 900,
        waitMs: 300,
        timeoutMs: 30000,
        preScript: CAMBIAR_FONDO,
      });
      const r = shot.preScriptResult;
      assert.ok(r, 'el script no devolvio resultado');
      assert.equal(r.listo, true, 'la consola no termino de arrancar');

      // 1. Se elige un fondo claro: se aplica en vivo al tema claro activo.
      assert.equal(r.claro.bg, '#dfe8ff');
      assert.equal(r.claro.bodyBg, 'rgb(223, 232, 255)');
      assert.equal(r.claro.meta, '#dfe8ff');
      assert.match(r.claro.panel, /^rgba\(/, `el panel conserva el alpha: ${r.claro.panel}`);
      assert.equal(r.claro.bgLight, '#dfe8ff');
      assert.equal(r.claro.bgCss['--bg'], '#dfe8ff', 'boot.js recibe las variables derivadas');
      assert.ok(r.claro.bgCss['--text'], 'la tinta tambien viaja a boot.js');
      assert.ok(r.claro.inlineText, 'el texto se recolorea con el fondo');
      assert.equal(r.claro.claroHabilitado, true);
      assert.equal(r.claro.msg, '', 'un fondo claro para un tema claro no avisa');

      // 2. Quitarlo devuelve el fondo del tema y borra el css guardado.
      assert.equal(r.sinFondo.bodyBg, 'rgb(245, 239, 226)');
      assert.equal(r.sinFondo.bgLight, '');
      assert.equal(r.sinFondo.bgCss, null);
      assert.equal(r.sinFondo.inlineText, '', 'sin fondo vuelve el texto del tema');
      assert.equal(r.sinFondo.claroHabilitado, false);

      // 3. El fondo oscuro no toca el tema claro y sí el oscuro.
      assert.equal(r.oscuro.bg, '#101820');
      assert.equal(r.oscuro.bodyBg, 'rgb(16, 24, 32)');
      assert.equal(r.oscuro.bgDark, '#101820');

      // 4. Volver a un tema claro no arrastra el fondo oscuro.
      assert.equal(r.vueltaAlTema.bodyBg, 'rgb(245, 239, 226)');
      assert.equal(r.vueltaAlTema.bg, '#f5efe2');

      // 5. Los dos fondos quedan guardados en la casa.
      assert.equal(r.settings.bgDark, '#101820');
      assert.equal(r.settings.bgLight, '');
      assert.equal(r.settings.theme, 'paper');

      const ruido = /favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i;
      const reales = shot.consoleErrors.filter((e) => !ruido.test(e.text ?? ''));
      assert.deepEqual(reales.map((e) => e.text), [], 'errores de consola');
    } finally {
      await instance.close();
    }
  }
);
