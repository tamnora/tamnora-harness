// El visor de archivos maximizado tiene que entrar en la ventana.
//
// La consola aplica `zoom` al <html> según la escala de la apariencia. Con
// `100vw`/`100dvh`, el modal se renderizaba multiplicado por ese zoom y los
// botones de la derecha (cerrar, eliminar, maximizar) quedaban fuera de la
// pantalla. Este test abre un SVG de verdad, maximiza y mide con zoom.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { captureScreenshot, findBrowserPath } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="1915" height="1018"><rect width="1915" height="1018" fill="#0f172a"/></svg>';

const MEDIR = (zoom) => `(async () => {
  const ex = await import('/explorer.js');
  ex.openImagePreview('dibujo.svg', 'dibujo.svg', 15839, ${JSON.stringify(SVG)});
  document.getElementById('file-max').click();
  document.documentElement.style.zoom = '${zoom}';
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const rect = (sel) => {
    const n = document.querySelector(sel);
    const r = n.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), right: Math.round(r.right), bottom: Math.round(r.bottom) };
  };
  return {
    vw: innerWidth,
    vh: innerHeight,
    modal: rect('#file-modal'),
    close: rect('#file-close'),
    max: rect('#file-max'),
    botones: [...document.querySelectorAll('#file-modal .file-actions .btn')]
      .filter((b) => !b.hidden)
      .map((b) => ({ t: b.textContent.trim() || b.id, right: Math.round(b.getBoundingClientRect().right) })),
  };
})()`;

const ICONOS = `(async () => {
  const ex = await import('/explorer.js');
  await ex.openFilePreview('dibujo.svg', 'dibujo.svg', 15839, ${JSON.stringify(SVG)});
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  return [...document.querySelectorAll('#file-modal .file-actions .btn')]
    .filter((b) => b.getClientRects().length)
    .map((b) => {
      const caja = b.getBoundingClientRect();
      const glifo = b.querySelector('svg')?.getBoundingClientRect();
      return {
        id: b.id,
        texto: b.textContent.trim(),
        icono: Boolean(glifo),
        // Cuanto se corre el glifo respecto del centro del boton.
        desvio: glifo
          ? [
              Math.round(glifo.left + glifo.width / 2 - (caja.left + caja.width / 2)),
              Math.round(glifo.top + glifo.height / 2 - (caja.top + caja.height / 2)),
            ]
          : null,
      };
    });
})()`;

test('los botones del visor son iconos, sin texto y centrados', async (t) => {
  if (!HAY_NAVEGADOR) return t.skip('sin navegador headless');
  const cwd = mkdtempSync(path.join(tmpdir(), 'tamnora-modal-'));
  writeFileSync(path.join(cwd, 'dibujo.svg'), SVG);
  const { instance, base } = await startServer({ cwd });
  try {
    const shot = await captureScreenshot(base, {
      allowPrivate: true,
      width: 1280,
      height: 800,
      waitMs: 300,
      timeoutMs: 30000,
      preScript: ICONOS,
    });
    const botones = shot.preScriptResult;
    assert.ok(botones?.length >= 6, `faltan botones en el visor: ${JSON.stringify(botones)}`);
    for (const b of botones) {
      assert.equal(b.texto, '', `"${b.id}" todavia muestra texto en vez de icono`);
      assert.equal(b.icono, true, `"${b.id}" no tiene icono`);
      assert.ok(
        Math.abs(b.desvio[0]) <= 1 && Math.abs(b.desvio[1]) <= 1,
        `el icono de "${b.id}" no esta centrado: ${JSON.stringify(b.desvio)}`
      );
    }
  } finally {
    await instance.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('el visor maximizado entra en la ventana con la escala de la apariencia', async (t) => {
  if (!HAY_NAVEGADOR) return t.skip('sin navegador headless');
  const cwd = mkdtempSync(path.join(tmpdir(), 'tamnora-modal-'));
  writeFileSync(path.join(cwd, 'dibujo.svg'), SVG);
  const { instance, base } = await startServer({ cwd });
  try {
    for (const zoom of [1, 1.25]) {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 1280,
        height: 800,
        waitMs: 300,
        timeoutMs: 30000,
        preScript: MEDIR(zoom),
      });
      const r = shot.preScriptResult;
      assert.ok(r, `sin resultado con zoom ${zoom}`);
      for (const [que, box] of [['el modal', r.modal], ['cerrar', r.close], ['maximizar', r.max]]) {
        assert.ok(box.right <= r.vw + 1, `${que} se sale de la ventana con zoom ${zoom}: ${JSON.stringify(box)}`);
        assert.ok(box.bottom <= r.vh + 1, `${que} se sale por abajo con zoom ${zoom}: ${JSON.stringify(box)}`);
      }
      for (const boton of r.botones) {
        assert.ok(boton.right <= r.vw + 1, `"${boton.t}" se sale con zoom ${zoom}: ${boton.right} > ${r.vw}`);
      }
      assert.ok(r.botones.length >= 6, `faltan botones con zoom ${zoom}: ${JSON.stringify(r.botones)}`);
    }
  } finally {
    await instance.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});
