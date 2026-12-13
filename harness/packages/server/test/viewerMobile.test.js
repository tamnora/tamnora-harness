// El visor en pantalla de teléfono: que entre, que no desborde y que se pueda
// usar. Un modal que se sale de la ventana deja los botones de la derecha
// (cerrar, eliminar) fuera del alcance, y el buscador nuevo suma ancho a una fila
// de acciones que ya venía cargada.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { captureScreenshot, findBrowserPath } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());

const CODIGO = Array.from({ length: 30 }, (_, i) => `const linea${i + 1} = ${i + 1};`).join('\n');

function proyecto() {
  const cwd = mkdtempSync(path.join(tmpdir(), 'tamnora-movil-'));
  writeFileSync(path.join(cwd, 'largo.js'), CODIGO);
  writeFileSync(path.join(cwd, 'pagina.html'), '<h1>hola</h1>');
  return cwd;
}

/** Abre un archivo y mide el modal y su fila de acciones. */
const MEDIR = (archivo, nombre) => `(async () => {
  const ex = await import('/explorer.js');
  await ex.openFilePreview(${JSON.stringify(archivo)}, ${JSON.stringify(nombre)}, 0);
  document.querySelector('#file-tab-preview')?.click();
  // El buscador arranca oculto: se abre con Ctrl/Cmd+F, como lo usa la gente.
  document.querySelector('#file-modal').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true })
  );
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const rect = (n) => {
    const r = n.getBoundingClientRect();
    return { top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), left: Math.round(r.left), width: Math.round(r.width), height: Math.round(r.height) };
  };
  const modal = document.querySelector('#file-modal');
  // getClientRects() filtra lo que de verdad se dibuja: un botón dentro de un
  // contenedor oculto (las pestañas de un .js, sin vista previa) no tiene caja.
  const acciones = [...document.querySelectorAll('#file-modal .file-actions .btn')].filter((b) => b.getClientRects().length);
  const buscador = document.querySelector('#file-search-input');
  return {
    vw: innerWidth,
    vh: innerHeight,
    desborde: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    modal: rect(modal),
    botones: acciones.map((b) => ({ t: b.textContent.trim() || b.id, ...rect(b) })),
    buscador: rect(buscador),
    buscadorVisible: Boolean(buscador.offsetParent),
    tabs: [...document.querySelectorAll('#file-tabs .viewer-tab')].filter((b) => !b.hidden).map((b) => ({ t: b.textContent.trim(), ...rect(b) })),
  };
})()`;

test('el visor entra en 360 y 390 px sin desbordar', async (t) => {
  if (!HAY_NAVEGADOR) return t.skip('sin navegador headless');
  const cwd = proyecto();
  const { instance, base } = await startServer({ cwd });
  try {
    for (const ancho of [360, 390]) {
      for (const [archivo, nombre] of [['largo.js', 'largo.js'], ['pagina.html', 'pagina.html']]) {
        const shot = await captureScreenshot(base, {
          allowPrivate: true,
          width: ancho,
          height: 720,
          waitMs: 300,
          timeoutMs: 40000,
          preScript: MEDIR(archivo, nombre),
        });
        const r = shot.preScriptResult;
        assert.ok(r, `sin medidas en ${ancho}px (${archivo})`);
        const donde = `${ancho}px · ${archivo}`;

        assert.ok(r.desborde <= 1, `${donde}: la página desborda ${r.desborde}px`);
        assert.ok(r.modal.left >= 0, `${donde}: el modal arranca fuera de la pantalla`);
        assert.ok(r.modal.right <= r.vw + 1, `${donde}: el modal se sale por la derecha (${r.modal.right} > ${r.vw})`);
        assert.ok(r.modal.bottom <= r.vh + 1, `${donde}: el modal se sale por abajo`);

        // Todos los botones de la fila de acciones entran y se pueden tocar.
        for (const b of r.botones) {
          assert.ok(b.right <= r.vw + 1, `${donde}: "${b.t}" se sale (${b.right} > ${r.vw})`);
          assert.ok(b.left >= 0, `${donde}: "${b.t}" arranca fuera de la pantalla`);
          assert.ok(b.height >= 28, `${donde}: "${b.t}" mide ${b.height}px de alto`);
        }

        // El buscador queda visible y con ancho usable (o en su propia línea).
        assert.equal(r.buscadorVisible, true, `${donde}: el buscador no se ve`);
        assert.ok(r.buscador.width >= 120, `${donde}: el buscador mide ${r.buscador.width}px`);
        assert.ok(r.buscador.right <= r.vw + 1, `${donde}: el buscador se sale`);

        // Las pestañas de un HTML entran.
        if (archivo.endsWith('.html')) {
          assert.equal(r.tabs.length, 2, `${donde}: faltan las pestañas`);
          for (const tab of r.tabs) assert.ok(tab.right <= r.vw + 1, `${donde}: la pestaña "${tab.t}" se sale`);
        }
      }
    }
  } finally {
    await instance.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('el visor de artefactos también entra en móvil', async (t) => {
  if (!HAY_NAVEGADOR) return t.skip('sin navegador headless');
  const cwd = proyecto();
  const { instance, base } = await startServer({ cwd });
  try {
    for (const ancho of [360, 390]) {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: ancho,
        height: 720,
        waitMs: 300,
        timeoutMs: 40000,
        preScript: `(async () => {
          const art = await import('/artifacts.js');
          art.openViewer({ code: '<p>hola</p>', kind: 'html', lang: 'html', title: 'HTML' });
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const modal = document.querySelector('#viewer-modal').getBoundingClientRect();
          const acciones = [...document.querySelectorAll('#viewer-modal .file-actions .btn')].filter((b) => !b.hidden);
          return {
            vw: innerWidth,
            desborde: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            modal: { right: Math.round(modal.right), bottom: Math.round(modal.bottom), left: Math.round(modal.left) },
            botones: acciones.map((b) => ({ t: b.textContent.trim() || b.id, right: Math.round(b.getBoundingClientRect().right), height: Math.round(b.getBoundingClientRect().height) })),
          };
        })()`,
      });
      const r = shot.preScriptResult;
      assert.ok(r, `sin medidas en ${ancho}px`);
      assert.ok(r.desborde <= 1, `${ancho}px: la página desborda ${r.desborde}px`);
      assert.ok(r.modal.left >= 0 && r.modal.right <= r.vw + 1, `${ancho}px: el modal se sale`);
      assert.ok(r.modal.bottom <= 720 + 1, `${ancho}px: el modal se sale por abajo`);
      for (const b of r.botones) {
        assert.ok(b.right <= r.vw + 1, `${ancho}px: "${b.t}" se sale (${b.right} > ${r.vw})`);
        assert.ok(b.height >= 28, `${ancho}px: "${b.t}" mide ${b.height}px`);
      }
    }
  } finally {
    await instance.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});
