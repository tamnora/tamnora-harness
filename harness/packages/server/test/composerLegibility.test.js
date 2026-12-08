// Legibilidad del composer en movil. Los tres defectos que se veian en un 390px:
//
//  1. las pills se aplastaban ("tamnorn…", "sin o…", "A…") porque compartian una
//     sola fila con `max-width: 46vw` y `flex-wrap: nowrap`;
//  2. el menu del modo (min-width 210px, `left: 0`) se salia 26px por la derecha
//     y cortaba "Workspace Write", generando scroll horizontal;
//  3. las flechas de scroll (z-index 25) tapaban el menu, porque el composer tiene
//     `backdrop-filter` (crea contexto de apilamiento) y quedaba debajo.
//
// Con los tres arreglados, los dos menus del composer se reemplazaron por el modal:
// en movil el pill de modo y el de esfuerzo abren `#settings-modal`, que ya tiene
// esos `<select>` (un solo lugar donde se cambia, y sin repetir los cinco modos a
// mano en el HTML).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findBrowserPath, captureScreenshot } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());

const GUION = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // Esperar condiciones y no tiempos fijos: con la suite completa la maquina esta
  // cargada y el boot (auth + health + providers + modos) tarda mas.
  const waitFor = async (fn, ms = 15000) => {
    const fin = Date.now() + ms;
    while (Date.now() < fin) {
      try {
        if (fn()) return true;
      } catch (e) {
        /* todavia no */
      }
      await wait(50);
    }
    return false;
  };
  const doc = document.documentElement;
  const recorte = (el) => {
    if (!el) return null;
    const s = el.querySelector('span:not(.chevron)') || el;
    const box = el.getBoundingClientRect();
    return {
      texto: (s.textContent || '').trim(),
      ancho: Math.round(box.width),
      completo: s.scrollWidth <= s.clientWidth + 1,
    };
  };
  const out = { pills: {} };
  // El splash de arranque es fixed/inset:0 con z-index 9999: mientras este,
  // elementFromPoint devuelve su logo y todo lo de abajo parece tapado. La
  // senal fiable de "la consola ya se revelo" es dataset.boot === 'ok'.
  out.bootOk = await waitFor(() => document.documentElement.dataset.boot === 'ok', 30000);
  // Y que la pill de modo ya tenga su etiqueta (los modos llegan por HTTP).
  out.modoListo = await waitFor(() => {
    const m = document.getElementById('mode-pill');
    return m && m.textContent.trim() && m.textContent.trim() !== '—';
  }, 30000);

  // En reposo el composer esta colapsado y las pills ocultas (ancho 0).
  document.getElementById('composer-tools')?.click();
  await waitFor(() => {
    const b = document.getElementById('cwd-pill').getBoundingClientRect();
    return b.width > 0;
  });

  out.pills.cwd = recorte(document.getElementById('cwd-pill'));
  out.pills.modo = recorte(document.getElementById('mode-pill'));
  out.pills.modelo = recorte(document.getElementById('model-pill'));

  // En movil el pill de modo no abre un menu propio: abre el modal, que es el
  // unico lugar donde se cambia.
  const menuModo = document.getElementById('mode-menu');
  const modal = document.getElementById('settings-modal');
  document.getElementById('mode-pill').click();
  out.modalAbrio = await waitFor(() => modal.open === true);
  await wait(100);
  out.menuModoQuedo = !menuModo.hidden;
  const card = modal.querySelector('.modal-card');
  const c = card.getBoundingClientRect();
  out.modal = {
    visible: modal.open,
    izq: Math.round(c.left),
    der: Math.round(c.right),
    ventana: doc.clientWidth,
    seSaleDerecha: Math.round(c.right) > doc.clientWidth + 1,
    seSaleIzquierda: Math.round(c.left) < -1,
  };
  // Los controles del agente (modo, proveedor, modelo, esfuerzo) viajaron al modal.
  const selModo = document.getElementById('mode');
  const selEsfuerzo = document.getElementById('effort');
  out.controlesEnModal = Boolean(selModo && selEsfuerzo && modal.contains(selModo) && modal.contains(selEsfuerzo));
  out.modoTocable = selModo.getBoundingClientRect().height > 0;

  // El modal se pinta por encima de las flechas de scroll.
  const r = selModo.getBoundingClientRect();
  const arriba = document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2));
  out.modalArriba = modal.contains(arriba);
  out.queEstaArriba = arriba ? (arriba.tagName + '.' + (arriba.className || '') + '#' + (arriba.id || '')) : 'nada';
  out.scrollNavVisible = !document.getElementById('scroll-nav').hidden;

  // Cerrar y comprobar que el esfuerzo tambien abre el modal, no su menu propio.
  document.getElementById('settings-close').click();
  await waitFor(() => modal.open !== true);
  const menuEsfuerzo = document.getElementById('effort-menu');
  document.getElementById('effort-pill').click();
  out.modalDesdeEsfuerzo = await waitFor(() => modal.open === true);
  out.menuEsfuerzoQuedo = !menuEsfuerzo.hidden;
  document.getElementById('settings-close').click();
  await waitFor(() => modal.open !== true);

  out.overflow = doc.scrollWidth - doc.clientWidth;
  return out;
})()`;

test(
  'consola (movil): las pills se leen enteras y el modo se cambia en el modal',
  { skip: HAY_NAVEGADOR ? false : 'sin navegador headless', timeout: 90000 },
  async () => {
    const { instance, base } = await startServer();
    try {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 390,
        height: 844,
        waitMs: 500,
        timeoutMs: 30000,
        preScript: GUION,
      });
      const errores = shot.consoleErrors
        .map((e) => e?.text ?? e?.message ?? String(e))
        .filter((texto) => !/favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i.test(texto));
      assert.deepEqual(errores, [], 'la consola tiro errores');

      const r = shot.preScriptResult;
      assert.ok(r, 'la medicion no devolvio resultado');
      assert.equal(r.bootOk, true, 'el splash de arranque no se fue (dataset.boot != ok)');
      assert.equal(r.modoListo, true, 'los modos no llegaron (la pill de modo quedo vacia)');
      assert.equal(r.modalAbrio, true, 'el pill de modo no abrio el modal');

      // Las pills muestran su texto, no una elipsis de tres letras.
      assert.equal(r.pills.cwd.completo, true, `la pill de carpeta se corta: "${r.pills.cwd.texto}" (${r.pills.cwd.ancho}px)`);
      assert.equal(r.pills.modo.completo, true, `la pill de modo se corta: "${r.pills.modo.texto}"`);
      assert.equal(r.pills.modelo.completo, true, `la pill de modelo se corta: "${r.pills.modelo.texto}"`);

      // El pill ya no abre un menu propio: el editor unico es el modal.
      assert.equal(r.menuModoQuedo, false, 'el pill de modo sigue abriendo su menu duplicado');
      assert.equal(r.controlesEnModal, true, 'los controles (modo/esfuerzo) no estan dentro del modal');
      assert.equal(r.modoTocable, true, 'el select de modo no quedo tocable en el modal');
      assert.equal(r.modalDesdeEsfuerzo, true, 'el pill de esfuerzo no abrio el modal');
      assert.equal(r.menuEsfuerzoQuedo, false, 'el pill de esfuerzo sigue abriendo su menu duplicado');

      // El modal entra en pantalla por los dos lados.
      assert.equal(r.modal.seSaleDerecha, false, `el modal se sale por la derecha (der=${r.modal.der}, ventana=${r.modal.ventana})`);
      assert.equal(r.modal.seSaleIzquierda, false, `el modal se sale por la izquierda (izq=${r.modal.izq})`);

      // Y se pinta por encima de las flechas de scroll.
      assert.equal(
        r.modalArriba,
        true,
        `el modal queda debajo de ${r.queEstaArriba} (flechas de scroll visibles: ${r.scrollNavVisible})`
      );

      assert.equal(r.overflow, 0, `scroll horizontal de ${r.overflow}px`);
    } finally {
      await instance.close();
    }
  }
);
