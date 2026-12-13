// Buscar (Ctrl/Cmd+F), ajustar el ancho y permalinks de linea en el visor.
//
// Se prueba en el navegador porque todo esto es DOM: rangos de texto, seleccion,
// scroll y el hash. El visor de archivos y el de artefactos comparten
// `codeView.js`, asi que cada caso se mira en el que corresponde.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { captureScreenshot, findBrowserPath } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());

const CODIGO = [
  'const uno = 1;',
  'function dos() {',
  '  return uno + 1;',
  '}',
  '// fin',
].join('\n');

function proyecto() {
  const cwd = mkdtempSync(path.join(tmpdir(), 'tamnora-code-'));
  writeFileSync(path.join(cwd, 'app.js'), CODIGO);
  return cwd;
}

async function medir(base, script) {
  const shot = await captureScreenshot(base, {
    allowPrivate: true,
    width: 1280,
    height: 800,
    waitMs: 300,
    timeoutMs: 40000,
    preScript: script,
  });
  assert.ok(shot.preScriptResult, 'el navegador no devolvió resultado');
  return shot.preScriptResult;
}

test('buscar cuenta, navega y cierra con Esc sin cerrar el visor', async (t) => {
  if (!HAY_NAVEGADOR) return t.skip('sin navegador headless');
  const cwd = proyecto();
  const { instance, base } = await startServer({ cwd });
  try {
    const r = await medir(
      base,
      `(async () => {
        const ex = await import('/explorer.js');
        await ex.openFilePreview('app.js', 'app.js', 0);
        const modal = document.querySelector('#file-modal');
        // El atajo se maneja dentro del modal.
        modal.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
        const caja = document.querySelector('#file-search');
        const input = document.querySelector('#file-search-input');
        const abierta = !caja.hidden;
        const enfocado = document.activeElement === input;

        input.value = 'uno';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        const cuenta = document.querySelector('#file-search-count').textContent;
        const seleccion = String(window.getSelection?.() ?? '').slice(0, 20);

        const siguiente = () => {
          input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
          return document.querySelector('#file-search-count').textContent;
        };
        const segundo = siguiente();
        const tercero = siguiente();

        input.value = 'zzz';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        const sinNada = document.querySelector('#file-search-count').textContent;

        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        return {
          abierta,
          enfocado,
          cuenta,
          seleccion,
          segundo,
          tercero,
          sinNada,
          cerrada: caja.hidden,
          modalAbierto: modal.open,
        };
      })()`
    );

    assert.equal(r.abierta, true, 'Ctrl+F abre el buscador del visor');
    assert.equal(r.enfocado, true, 'el foco va al campo de búsqueda');
    // "uno" aparece dos veces: en el const y en el return.
    assert.equal(r.cuenta, '1/2');
    assert.equal(r.segundo, '2/2', 'Enter pasa a la siguiente coincidencia');
    assert.equal(r.tercero, '1/2', 'y da la vuelta');
    assert.equal(r.seleccion, 'uno', 'la coincidencia queda seleccionada');
    assert.equal(r.sinNada, 'sin coincidencias');
    assert.equal(r.cerrada, true, 'Esc cierra el buscador');
    assert.equal(r.modalAbierto, true, 'Esc no cierra el visor mientras se busca');
  } finally {
    await instance.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('ajustar el ancho envuelve el código y esconde el gutter', async (t) => {
  if (!HAY_NAVEGADOR) return t.skip('sin navegador headless');
  const cwd = proyecto();
  const { instance, base } = await startServer({ cwd });
  try {
    const r = await medir(
      base,
      `(async () => {
        const ex = await import('/explorer.js');
        await ex.openFilePreview('app.js', 'app.js', 0);
        const boton = document.querySelector('#file-wrap');
        const code = document.querySelector('#file-code');
        const antes = getComputedStyle(document.querySelector('#file-content')).whiteSpace;
        boton.click();
        const despues = getComputedStyle(document.querySelector('#file-content')).whiteSpace;
        const gutter = getComputedStyle(document.querySelector('#file-gutter')).display;
        const apretado = boton.getAttribute('aria-pressed');
        boton.click();
        return {
          antes,
          despues,
          gutter,
          apretado,
          vuelve: getComputedStyle(document.querySelector('#file-content')).whiteSpace,
        };
      })()`
    );

    assert.equal(r.antes, 'pre');
    assert.equal(r.despues, 'pre-wrap', 'el código envuelve');
    assert.equal(r.gutter, 'none', 'el gutter se esconde: ya no alinearía');
    assert.equal(r.apretado, 'true');
    assert.equal(r.vuelve, 'pre', 'se puede volver atrás');
  } finally {
    await instance.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('click en un número de línea deja el permalink #L y lo marca', async (t) => {
  if (!HAY_NAVEGADOR) return t.skip('sin navegador headless');
  const cwd = proyecto();
  const { instance, base } = await startServer({ cwd });
  try {
    const r = await medir(
      base,
      `(async () => {
        const ex = await import('/explorer.js');
        await ex.openFilePreview('app.js', 'app.js', 0);
        const gutter = document.querySelector('#file-gutter');
        const lineas = [...gutter.querySelectorAll('.ln')];
        const cuantas = lineas.length;
        lineas[2].click();
        await new Promise((r) => setTimeout(r, 120));
        const activa = [...gutter.querySelectorAll('.ln.is-active')].map((n) => n.textContent);
        const hash = location.hash;
        // Abrir otro archivo con el hash puesto lo lleva a la misma linea.
        await ex.openFilePreview('app.js', 'app.js', 0);
        await new Promise((r) => setTimeout(r, 120));
        const despues = [...gutter.querySelectorAll('.ln.is-active')].map((n) => n.textContent);
        return { cuantas, activa, hash, despues };
      })()`
    );

    assert.equal(r.cuantas, 5, 'una línea por renglón del archivo');
    assert.deepEqual(r.activa, ['3'], 'la línea clickeada queda marcada');
    assert.equal(r.hash, '#L3', 'el permalink queda en la URL');
    assert.deepEqual(r.despues, ['3'], 'al reabrir con el hash, va a esa línea');
  } finally {
    await instance.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('el visor de artefactos tiene lo mismo y no toca el hash', async (t) => {
  if (!HAY_NAVEGADOR) return t.skip('sin navegador headless');
  const cwd = proyecto();
  const { instance, base } = await startServer({ cwd });
  try {
    const r = await medir(
      base,
      `(async () => {
        const art = await import('/artifacts.js');
        location.hash = '';
        art.openViewer({ code: 'uno\\ndos\\nuno', lang: 'js', title: 'bloque' });
        const modal = document.querySelector('#viewer-modal');
        const gutter = document.querySelector('#viewer-gutter');
        const lineas = [...gutter.querySelectorAll('.ln')];

        modal.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
        const input = document.querySelector('#viewer-search-input');
        input.value = 'uno';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        const cuenta = document.querySelector('#viewer-search-count').textContent;

        lineas[1].click();
        await new Promise((r) => setTimeout(r, 100));
        const activa = [...gutter.querySelectorAll('.ln.is-active')].map((n) => n.textContent);

        document.querySelector('#viewer-wrap').click();
        const envuelve = document.querySelector('#viewer-code').classList.contains('wrap');
        return { cuantas: lineas.length, cuenta, activa, hash: location.hash, envuelve };
      })()`
    );

    assert.equal(r.cuantas, 3);
    assert.equal(r.cuenta, '1/2');
    assert.deepEqual(r.activa, ['2']);
    assert.equal(r.hash, '', 'el artefacto no escribe el permalink en la URL');
    assert.equal(r.envuelve, true);
  } finally {
    await instance.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});
