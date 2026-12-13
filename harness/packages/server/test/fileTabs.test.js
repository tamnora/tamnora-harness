// Pestañas del visor de archivos (código / vista previa) y refresco al guardar.
//
// El visor de archivos usaba un botón que alternaba; ahora usa las mismas dos
// pestañas que el visor de artefactos. Lo que se prueba es la conducta real en el
// navegador: que la pestaña de vista previa cargue el HTML servido por el server,
// que las imágenes abran en su vista y que al guardar no haya que cerrar el modal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { captureScreenshot, findBrowserPath } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());

const HTML = '<h1 id="t">hola</h1><link rel="stylesheet" href="./css/app.css">';
const CSS = 'h1 { color: rgb(200, 0, 0); }';
const MD = '# Título\n\nprimer párrafo';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#0f172a"/></svg>';

function proyecto() {
  const cwd = mkdtempSync(path.join(tmpdir(), 'tamnora-tabs-'));
  writeFileSync(path.join(cwd, 'index.html'), HTML);
  writeFileSync(path.join(cwd, 'nota.md'), MD);
  writeFileSync(path.join(cwd, 'dibujo.svg'), SVG);
  return cwd;
}

/** Abre un archivo desde el explorador (como un click en el árbol). */
const ABRIR = (rel, name) => `(async () => {
  const ex = await import('/explorer.js');
  await ex.openFilePreview(${JSON.stringify(rel)}, ${JSON.stringify(name)}, 0);
  return {
    abierto: document.querySelector('#file-modal')?.open,
    tabs: !document.querySelector('#file-tabs')?.hidden,
    activa: document.querySelector('#file-tab-code')?.classList.contains('is-active') ? 'code' : 'preview',
  };
})()`;

async function medir(base, script) {
  const shot = await captureScreenshot(base, {
    allowPrivate: true,
    width: 1280,
    height: 800,
    waitMs: 300,
    timeoutMs: 30000,
    preScript: script,
  });
  assert.ok(shot.preScriptResult, 'el navegador no devolvió resultado');
  return shot.preScriptResult;
}

test('el HTML se ve en la pestaña de vista previa, servido por el server', async (t) => {
  if (!HAY_NAVEGADOR) return t.skip('sin navegador headless');
  const cwd = proyecto();
  const { instance, base } = await startServer({ cwd });
  try {
    const abierto = await medir(base, ABRIR('index.html', 'index.html'));
    assert.equal(abierto.abierto, true);
    assert.equal(abierto.tabs, true, 'un HTML tiene las dos pestañas');
    assert.equal(abierta(abierto), 'code', 'abre en el código');

    const vista = await medir(
      base,
      `(async () => {
        const ex = await import('/explorer.js');
        await ex.openFilePreview('index.html', 'index.html', 0);
        document.querySelector('#file-tab-preview').click();
        await new Promise((r) => setTimeout(r, 1500));
        const frame = document.querySelector('#file-frame');
        return {
          activa: document.querySelector('#file-tab-preview')?.classList.contains('is-active'),
          codeOculto: document.querySelector('#file-code')?.hidden,
          stage: !document.querySelector('#file-stage')?.hidden,
          src: frame?.getAttribute('src'),
          sandbox: frame?.getAttribute('sandbox'),
        };
      })()`
    );
    assert.equal(vista.activa, true);
    assert.equal(vista.codeOculto, true);
    assert.equal(vista.stage, true);
    assert.match(vista.src, /^\/api\/preview\/[A-Za-z0-9_-]{12}\/index\.html$/);
    assert.match(vista.sandbox, /allow-scripts/);
  } finally {
    await instance.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('al guardar, la vista previa se refresca sin cerrar el modal', async (t) => {
  if (!HAY_NAVEGADOR) return t.skip('sin navegador headless');
  const cwd = proyecto();
  const { instance, base } = await startServer({ cwd });
  try {
    const r = await medir(
      base,
      `(async () => {
        const ex = await import('/explorer.js');
        await ex.openFilePreview('index.html', 'index.html', 0);
        document.querySelector('#file-tab-preview').click();
        await new Promise((r) => setTimeout(r, 1200));
        const antes = document.querySelector('#file-frame').getAttribute('src');
        ex.startFileEdit();
        document.querySelector('#file-editor').value = '<h1 id="t">cambiado</h1>';
        await ex.saveFileEdit();
        await new Promise((r) => setTimeout(r, 1200));
        return {
          antes,
          despues: document.querySelector('#file-frame').getAttribute('src'),
          sigueAbierto: document.querySelector('#file-modal')?.open,
          stage: !document.querySelector('#file-stage')?.hidden,
        };
      })()`
    );
    assert.equal(r.sigueAbierto, true, 'guardar no cierra el visor');
    assert.equal(r.stage, true, 'la vista previa sigue a la vista');
    // Id nuevo de vista previa: el archivo se vuelve a pedir, sin cache.
    assert.notEqual(r.despues, r.antes, 'la vista previa se recarga con un id nuevo');
  } finally {
    await instance.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('un svg abre en la vista y su pestaña de código muestra el fuente', async (t) => {
  if (!HAY_NAVEGADOR) return t.skip('sin navegador headless');
  const cwd = proyecto();
  const { instance, base } = await startServer({ cwd });
  try {
    const r = await medir(
      base,
      `(async () => {
        const ex = await import('/explorer.js');
        await ex.openImagePreview('dibujo.svg', 'dibujo.svg', ${SVG.length}, ${JSON.stringify(SVG)});
        const imagen = document.querySelector('#file-image');
        const imagenVisible = !imagen.hidden;
        const activaImagen = document.querySelector('#file-tab-preview')?.classList.contains('is-active');
        document.querySelector('#file-tab-code').click();
        await new Promise((r) => setTimeout(r, 300));
        return {
          imagenVisible,
          imagenOcultaEnCodigo: imagen.hidden,
          activaImagen,
          codeVisible: !document.querySelector('#file-code').hidden,
          texto: document.querySelector('#file-content')?.textContent ?? '',
        };
      })()`
    );
    assert.equal(r.imagenVisible, true, 'la imagen es la vista principal');
    assert.equal(r.activaImagen, true, 'arranca en la pestaña de vista previa');
    assert.equal(r.imagenOcultaEnCodigo, true, 'en la pestaña de código la imagen se oculta');
    assert.equal(r.codeVisible, true);
    assert.match(r.texto, /<svg/);
  } finally {
    await instance.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('el markdown se previsualiza como markdown y se refresca al guardar', async (t) => {
  if (!HAY_NAVEGADOR) return t.skip('sin navegador headless');
  const cwd = proyecto();
  const { instance, base } = await startServer({ cwd });
  try {
    const r = await medir(
      base,
      `(async () => {
        const ex = await import('/explorer.js');
        await ex.openFilePreview('nota.md', 'nota.md', 0);
        document.querySelector('#file-tab-preview').click();
        await new Promise((r) => setTimeout(r, 400));
        const h = document.querySelector('#file-render h1')?.textContent ?? '';
        ex.startFileEdit();
        document.querySelector('#file-editor').value = '# Título\\n\\nsegundo párrafo';
        await ex.saveFileEdit();
        await new Promise((r) => setTimeout(r, 600));
        return {
          titulo: h,
          parrafos: [...document.querySelectorAll('#file-render p')].map((p) => p.textContent),
          render: !document.querySelector('#file-render').hidden,
        };
      })()`
    );
    assert.equal(r.render, true, 'el markdown se renderiza, no se muestra crudo');
    assert.equal(r.titulo, 'Título');
    assert.ok(
      r.parrafos.some((p) => p.includes('segundo párrafo')),
      `la vista previa muestra el texto guardado: ${JSON.stringify(r.parrafos)}`
    );
    assert.match(readFileSync(path.join(cwd, 'nota.md'), 'utf8'), /segundo párrafo/);
  } finally {
    await instance.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});

function abierta(resultado) {
  return resultado.activa;
}
