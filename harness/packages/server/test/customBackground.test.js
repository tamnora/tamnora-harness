// Dos temas con presets y tres colores editables (fondo/texto/acento): se
// aplican en vivo, derivan el resto de la paleta y se guardan en app.json.
// También verifica el fondo suave de la card "VOS".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureScreenshot, findBrowserPath } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());

const CAMBIAR = `(async () => {
  const chrome = await import('/chrome.js');
  const root = document.documentElement;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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
  const snapshot = async () => ({
    theme: root.dataset.theme,
    scheme: root.dataset.scheme,
    bg: getComputedStyle(root).getPropertyValue('--bg').trim(),
    panel: getComputedStyle(root).getPropertyValue('--panel').trim(),
    inlineBg: root.style.getPropertyValue('--bg').trim(),
    inlineText: root.style.getPropertyValue('--text').trim(),
    inlineAccent: root.style.getPropertyValue('--accent').trim(),
    bodyBg: getComputedStyle(document.body).backgroundColor,
    meta: document.querySelector('meta[name="theme-color"]').content,
    stored: JSON.parse(localStorage.getItem('tamnora-console-appearance')),
    bgClear: !document.getElementById('apariencia-color-bg-clear').disabled,
    preset: (document.querySelector('#apariencia-presets .theme-swatch.active') || {}).dataset?.presetPick || null,
    bubbleBg: (() => {
      const msg = document.createElement('div');
      msg.className = 'msg user';
      const bubble = document.createElement('div');
      bubble.className = 'bubble';
      bubble.textContent = 'hola';
      msg.append(bubble);
      document.body.append(msg);
      const color = getComputedStyle(bubble).backgroundColor;
      msg.remove();
      return color;
    })(),
  });

  const listo = await booteado();
  // El guardado va por PUT /api/settings y es asincronico: esperar un tiempo
  // fijo hacia fallar el test bajo carga (la ultima escritura llegaba tarde).
  const guardado = async (pred) => {
    for (let i = 0; i < 60; i += 1) {
      const data = await (await fetch('/api/settings')).json();
      if (pred(data.settings.appearance)) return data.settings.appearance;
      await wait(100);
    }
    return (await (await fetch('/api/settings')).json()).settings.appearance;
  };
  chrome.openSettingsPanel('apariencia');
  const inicial = await snapshot();

  pick('apariencia-color-bg', '#dfe8ff');
  await wait(350);
  const fondo = await snapshot();

  pick('apariencia-color-text', '#2a2438');
  pick('apariencia-color-accent', '#5b4bdb');
  await wait(350);
  const tinta = await snapshot();

  document.querySelector('#apariencia-presets [data-preset-pick="github"]').click();
  await wait(300);
  const github = await snapshot();

  document.querySelector('#apariencia-themes [data-theme-pick="dark"]').click();
  await wait(300);
  const oscuro = await snapshot();

  pick('apariencia-color-accent', '#7aa2ff');
  await wait(300);
  const oscuroPropio = await snapshot();

  document.querySelector('#apariencia-themes [data-theme-pick="light"]').click();
  await wait(300);
  const vuelta = await snapshot();

  const settings = await guardado(
    (a) => a.theme === 'light' && a.presets?.light === 'github' && a.colors?.dark?.accent === '#7aa2ff'
  );
  return { listo, inicial, fondo, tinta, github, oscuro, oscuroPropio, vuelta, settings };
})()`;

test(
  'los dos temas editan fondo, texto y acento, y la card VOS toma el tinte',
  { skip: HAY_NAVEGADOR ? false : 'sin navegador headless', timeout: 90000 },
  async () => {
    const { instance, base } = await startServer();
    try {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 1280,
        height: 960,
        waitMs: 300,
        timeoutMs: 30000,
        preScript: CAMBIAR,
      });
      const r = shot.preScriptResult;
      assert.ok(r, 'el script no devolvio resultado');
      assert.equal(r.listo, true, 'la consola no termino de arrancar');

      // 1. Arranca en el tema claro con su preset, sin overrides.
      assert.equal(r.inicial.theme, 'paper');
      assert.equal(r.inicial.scheme, 'light');
      assert.equal(r.inicial.preset, 'paper');
      assert.equal(r.inicial.bg, '#f5efe2');
      assert.equal(r.inicial.inlineBg, '');
      assert.notEqual(r.inicial.bubbleBg, 'rgba(0, 0, 0, 0)', 'la card VOS tiene fondo');

      // 2. El fondo elegido se aplica y arrastra las superficies.
      assert.equal(r.fondo.bg, '#dfe8ff');
      assert.equal(r.fondo.bodyBg, 'rgb(223, 232, 255)');
      assert.equal(r.fondo.meta, '#dfe8ff');
      assert.equal(r.fondo.inlineBg, '#dfe8ff');
      assert.match(r.fondo.panel, /^rgba\(/);
      assert.equal(r.fondo.stored.colors.light.bg, '#dfe8ff');
      assert.equal(r.fondo.bgClear, true);

      // 3. Texto y acento propios: se aplican y quedan guardados los tres.
      assert.ok(r.tinta.inlineText, 'el texto se recolorea');
      assert.ok(r.tinta.inlineAccent, 'el acento se recolorea');
      assert.equal(r.tinta.stored.colors.light.text, '#2a2438');
      assert.equal(r.tinta.stored.colors.light.accent, '#5b4bdb');

      // 4. Cambiar de preset limpia los colores y vuelve al preset exacto.
      assert.equal(r.github.theme, 'github');
      assert.equal(r.github.bg, '#ffffff');
      assert.equal(r.github.inlineBg, '');
      assert.equal(r.github.stored.colors.light, null);
      assert.equal(r.github.preset, 'github');

      // 5. El tema oscuro guarda sus propios colores, separados del claro.
      assert.equal(r.oscuro.theme, 'mocha');
      assert.equal(r.oscuro.scheme, 'dark');
      assert.equal(r.oscuro.bg, '#211912');
      assert.equal(r.oscuro.preset, 'mocha');
      assert.equal(r.oscuroPropio.stored.colors.dark.accent, '#7aa2ff');
      assert.ok(r.oscuroPropio.inlineAccent, 'el acento del tema oscuro se aplica');

      // 6. Volver al claro conserva el preset y no arrastra el acento oscuro.
      assert.equal(r.vuelta.theme, 'github');
      assert.equal(r.vuelta.bg, '#ffffff');
      assert.equal(r.vuelta.stored.colors.light, null);

      // 7. Lo que quedó en app.json.
      assert.equal(r.settings.theme, 'light');
      assert.deepEqual(r.settings.presets, { light: 'github', dark: 'mocha' });
      assert.equal(r.settings.colors.light, null);
      assert.equal(r.settings.colors.dark.accent, '#7aa2ff');

      const ruido = /favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i;
      const reales = shot.consoleErrors.filter((e) => !ruido.test(e.text ?? ''));
      assert.deepEqual(reales.map((e) => e.text), [], 'errores de consola');
    } finally {
      await instance.close();
    }
  }
);
