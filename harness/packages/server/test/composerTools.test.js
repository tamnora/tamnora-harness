// En movil el composer se colapsa en reposo y las herramientas (modo, modelo,
// esfuerzo, estado del run) quedaban inalcanzables: para verlas habia que enfocar
// el input, y en movil enfocar abre el teclado, que tapa justo lo que se quiere
// tocar. Se agrega un boton de 3 puntos que las despliega sin enfocar el input.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findBrowserPath, captureScreenshot } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());

const GUION = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, ms = 10000) => {
    const fin = Date.now() + ms;
    while (Date.now() < fin) {
      try {
        const v = fn();
        if (v) return v;
      } catch (e) {
        /* todavia no */
      }
      await wait(50);
    }
    return null;
  };
  const form = document.getElementById('chat-form');
  const btn = document.getElementById('composer-tools');
  const top = document.querySelector('.composer-top');
  const status = document.getElementById('statusbar');
  const visible = (node) => {
    if (!node) return false;
    const box = node.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(node).visibility !== 'hidden';
  };
  const out = {};
  await wait(400);

  out.hayBoton = Boolean(btn);
  out.botonVisibleEnReposo = visible(btn);
  out.altoBoton = btn ? Math.round(btn.getBoundingClientRect().height) : 0;
  // El icono tiene que quedar centrado en su boton. Pisar el display:grid de
  // .add-btn con inline-flex lo dejaba 10px a la izquierda.
  if (btn) {
    const b = btn.getBoundingClientRect();
    const svg = btn.querySelector('svg');
    if (svg) {
      const s = svg.getBoundingClientRect();
      out.centrado = {
        dx: Math.round(s.left + s.width / 2 - (b.left + b.width / 2)),
        dy: Math.round(s.top + s.height / 2 - (b.top + b.height / 2)),
      };
    }
  }
  out.reposoCompacto = form.classList.contains('is-compact');
  // En reposo las herramientas estan ocultas: ese era el bug.
  out.topOcultoEnReposo = !visible(top) && !visible(status);

  btn?.click();
  await wait(250);
  out.abierto = {
    compacto: form.classList.contains('is-compact'),
    top: visible(top),
    status: visible(status),
    expanded: btn?.getAttribute('aria-expanded'),
  };
  // El input NO tiene que haberse enfocado: en movil eso abre el teclado.
  out.inputEnfocado = document.activeElement === document.getElementById('chat-input');

  // Se puede tocar el select de modo con las herramientas abiertas.
  const mode = document.getElementById('mode-pill');
  out.modeVisible = visible(mode);

  btn?.click();
  await wait(250);
  out.cerrado = {
    compacto: form.classList.contains('is-compact'),
    top: visible(top),
    expanded: btn?.getAttribute('aria-expanded'),
  };

  out.overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  return out;
})()`;

test(
  'consola (movil): el boton de 3 puntos despliega las herramientas del composer',
  { skip: HAY_NAVEGADOR ? false : 'sin navegador headless', timeout: 90000 },
  async () => {
    const { instance, base } = await startServer();
    try {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 390,
        height: 844,
        waitMs: 400,
        timeoutMs: 30000,
        preScript: GUION,
      });
      const errores = shot.consoleErrors
        .map((e) => e?.text ?? e?.message ?? String(e))
        .filter((texto) => !/favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i.test(texto));
      assert.deepEqual(errores, [], 'la consola tiro errores al usar el boton');

      const r = shot.preScriptResult;
      assert.ok(r, 'la medicion no devolvio resultado');
      assert.equal(r.hayBoton, true, 'falta el boton de 3 puntos');
      assert.equal(r.botonVisibleEnReposo, true, 'tiene que verse sin enfocar el input');
      assert.ok(r.altoBoton >= 28, `el boton mide ${r.altoBoton}px (minimo tactil 28)`);
      assert.ok(r.centrado, 'no se pudo medir el centrado del icono');
      assert.equal(r.centrado.dx, 0, `el icono esta ${r.centrado.dx}px descentrado en horizontal`);
      assert.equal(r.centrado.dy, 0, `el icono esta ${r.centrado.dy}px descentrado en vertical`);
      assert.equal(r.reposoCompacto, true, 'el composer arranca colapsado');
      assert.equal(r.topOcultoEnReposo, true, 'en reposo las herramientas estan ocultas');

      assert.equal(r.abierto.compacto, false, 'tocar el boton despliega el composer');
      assert.equal(r.abierto.top, true, 'se ven las pills (modo, carpeta, modelo)');
      assert.equal(r.abierto.status, true, 'se ve el estado del run');
      assert.equal(r.abierto.expanded, 'true', 'el boton anuncia que esta abierto');
      assert.equal(r.modeVisible, true, 'el select de modo queda tocable');
      assert.equal(r.inputEnfocado, false, 'no enfoca el input: en movil abriria el teclado');

      assert.equal(r.cerrado.compacto, true, 'tocar de nuevo vuelve a colapsar');
      assert.equal(r.cerrado.top, false);
      assert.equal(r.cerrado.expanded, 'false');
      assert.equal(r.overflow, 0, `scroll horizontal de ${r.overflow}px`);
    } finally {
      await instance.close();
    }
  }
);

test(
  'consola (escritorio): el boton de 3 puntos no aparece (no hay nada que desplegar)',
  { skip: HAY_NAVEGADOR ? false : 'sin navegador headless', timeout: 90000 },
  async () => {
    const { instance, base } = await startServer();
    try {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 1280,
        height: 800,
        waitMs: 400,
        timeoutMs: 30000,
        preScript: `(() => {
          const btn = document.getElementById('composer-tools');
          const box = btn.getBoundingClientRect();
          return { visible: box.width > 0 && box.height > 0, display: getComputedStyle(btn).display };
        })()`,
      });
      const r = shot.preScriptResult;
      assert.equal(r.visible, false, 'en escritorio el boton se esconde');
      assert.equal(r.display, 'none');
    } finally {
      await instance.close();
    }
  }
);
