// Imprimir / exportar a PDF la vista previa y descargar los binarios.
//
// Un .xlsx no se puede previsualizar (el server responde 415), pero el visor
// tiene que abrirse igual para poder bajarlo a mano; y una vista previa
// (markdown, HTML o imagen) ofrece imprimir y exportar a PDF, que es el mismo
// diálogo del sistema con «Guardar como PDF» como destino.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { captureScreenshot, findBrowserPath } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());

const MD = ['# Libro de ventas', '', '| Concepto | Importe |', '| --- | --- |', '| Facturas | 100 |'].join('\n');
const HTML = '<h1 id="t">hola</h1>';
// Un xlsx de verdad: cabecera zip con bytes nulos que el server no lee como texto.
const XLSX = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00]);

function proyecto() {
  const cwd = mkdtempSync(path.join(tmpdir(), 'tamnora-print-'));
  writeFileSync(path.join(cwd, 'nota.md'), MD);
  writeFileSync(path.join(cwd, 'pagina.html'), HTML);
  writeFileSync(path.join(cwd, 'datos.xlsx'), XLSX);
  return cwd;
}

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

test('un xlsx abre el visor con la descarga a mano', async (t) => {
  if (!HAY_NAVEGADOR) return t.skip('sin navegador headless');
  const cwd = proyecto();
  const { instance, base } = await startServer({ cwd });
  try {
    const r = await medir(
      base,
      `(async () => {
        const ex = await import('/explorer.js');
        await ex.openFilePreview('datos.xlsx', 'datos.xlsx', ${XLSX.length});
        const res = await fetch(ex.rawFileUrl('datos.xlsx', { download: true }));
        const bytes = new Uint8Array(await res.arrayBuffer());
        return {
          abierto: Boolean(document.querySelector('#file-modal')?.open),
          titulo: document.querySelector('#file-title')?.textContent ?? '',
          meta: document.querySelector('#file-meta')?.textContent ?? '',
          texto: document.querySelector('#file-content')?.textContent ?? '',
          descargar: !document.querySelector('#file-download').hidden,
          imprimirOculto: document.querySelector('#file-print').hidden,
          pdfOculto: document.querySelector('#file-pdf').hidden,
          status: res.status,
          bytes: bytes.length,
        };
      })()`
    );
    assert.equal(r.abierto, true, 'el visor se abre para un binario');
    assert.equal(r.titulo, 'datos.xlsx');
    assert.match(r.meta, /sin vista previa/);
    assert.match(r.texto, /binarios/i, `el visor dice por qué no hay vista previa: ${r.texto}`);
    assert.equal(r.descargar, true, 'descargar queda a la vista');
    assert.equal(r.imprimirOculto, true, 'sin vista previa no se ofrece imprimir');
    assert.equal(r.pdfOculto, true, 'sin vista previa no se ofrece PDF');
    assert.equal(r.status, 200, 'la descarga del binario funciona');
    assert.equal(r.bytes, XLSX.length, 'el archivo baja entero');
  } finally {
    await instance.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('el markdown ofrece imprimir y PDF con el contenido renderizado', async (t) => {
  if (!HAY_NAVEGADOR) return t.skip('sin navegador headless');
  const cwd = proyecto();
  const { instance, base } = await startServer({ cwd });
  try {
    const r = await medir(
      base,
      `(async () => {
        const ex = await import('/explorer.js');
        await ex.openFilePreview('nota.md', 'nota.md', 0);
        const source = await ex.filePreviewPrintSource();
        return {
          imprimir: !document.querySelector('#file-print').hidden,
          pdf: !document.querySelector('#file-pdf').hidden,
          base: source.base,
          body: source.body,
          html: ex.printDocumentHtml(source),
          origen: location.origin,
        };
      })()`
    );
    assert.equal(r.imprimir, true, 'imprimir está a la vista');
    assert.equal(r.pdf, true, 'exportar a PDF está a la vista');
    assert.equal(r.base, `${r.origen}/`, 'las imágenes relativas se resuelven contra la consola');
    assert.match(r.body, /<table/, `el markdown se imprime como tabla: ${r.body}`);
    assert.match(r.body, /Facturas/);
    assert.ok(r.html.includes(`<base href="${r.base}">`), 'el documento fija la base');
    assert.match(r.html, /<title>nota<\/title>/, 'el título es el nombre del archivo (nombre del PDF)');
    assert.match(r.html, /script-src 'none'/, 'el marco no deja correr el JS de la página impresa');
  } finally {
    await instance.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('el HTML de la vista previa se imprime tal cual lo sirve el server', async (t) => {
  if (!HAY_NAVEGADOR) return t.skip('sin navegador headless');
  const cwd = proyecto();
  const { instance, base } = await startServer({ cwd });
  try {
    const r = await medir(
      base,
      `(async () => {
        const ex = await import('/explorer.js');
        await ex.openFilePreview('pagina.html', 'pagina.html', 0);
        document.querySelector('#file-tab-preview').click();
        await new Promise((r) => setTimeout(r, 1200));
        const source = await ex.filePreviewPrintSource();
        return {
          imprimir: !document.querySelector('#file-print').hidden,
          base: source?.base ?? '',
          raw: source?.raw ?? '',
          html: source ? ex.printDocumentHtml(source) : '',
        };
      })()`
    );
    assert.equal(r.imprimir, true, 'imprimir está a la vista');
    assert.match(r.base, /\/api\/preview\/[A-Za-z0-9_-]{12}\/pagina\.html$/, `base de la vista previa: ${r.base}`);
    assert.match(r.raw, /<h1 id="t">hola<\/h1>/, 'se imprime la página del proyecto');
    assert.ok(r.html.includes(`<base href="${r.base}">`), 'sus rutas relativas resuelven contra la vista previa');
  } finally {
    await instance.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('imprimir arma el marco oculto con la vista previa adentro', async (t) => {
  if (!HAY_NAVEGADOR) return t.skip('sin navegador headless');
  const cwd = proyecto();
  const { instance, base } = await startServer({ cwd });
  try {
    const r = await medir(
      base,
      `(async () => {
        const ex = await import('/explorer.js');
        await ex.openFilePreview('nota.md', 'nota.md', 0);
        document.querySelector('#file-print').click();
        await new Promise((r) => setTimeout(r, 800));
        const frame = document.querySelector('.print-frame');
        return {
          marco: Boolean(frame),
          tabla: Boolean(frame?.contentDocument?.querySelector('table')),
          titulo: frame?.contentDocument?.title ?? '',
        };
      })()`
    );
    assert.equal(r.marco, true, 'se crea el marco de impresión');
    assert.equal(r.tabla, true, 'el marco tiene la tabla del markdown');
    assert.equal(r.titulo, 'nota');
  } finally {
    await instance.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});
