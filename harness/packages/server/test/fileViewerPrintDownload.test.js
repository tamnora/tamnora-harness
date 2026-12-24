// Imprimir / exportar a PDF la vista previa y descargar los binarios.
//
// Un .xlsx no se puede previsualizar (el server responde 415), pero el visor
// tiene que abrirse igual para poder bajarlo a mano; y una vista previa
// (markdown, HTML o imagen) ofrece imprimir (el diálogo del sistema) y bajar un
// PDF A4 de verdad: el server lo arma con el navegador headless
// (`POST /api/files/pdf`) y vuelve como archivo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { captureScreenshot } from '../../core/src/browser/index.js';
import { HAY_NAVEGADOR, SIN_NAVEGADOR, startServer } from './helpers.js';

const MD = ['# Libro de ventas', '', '| Concepto | Importe |', '| --- | --- |', '| Facturas | 100 |'].join('\n');
const HTML = '<h1 id="t">hola</h1>';
// Un xlsx de verdad: cabecera zip con bytes nulos que el server no lee como texto.
const XLSX = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00]);

// Un PDF de dos paginas con texto: lo dibuja pdf.js en un canvas, asi que alcanza
// con que sea un PDF valido. La segunda pagina dice otra cosa, para ver que la
// navegacion cambia el dibujo.
function pdfMinimo() {
  const paginas = ['BT /F1 24 Tf 72 720 Td (Hola PDF) Tj ET', 'BT /F1 24 Tf 72 720 Td (Segunda pagina) Tj ET'];
  const objetos = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${paginas[0].length} >>\nstream\n${paginas[0]}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>',
    `<< /Length ${paginas[1].length} >>\nstream\n${paginas[1]}\nendstream`,
  ];
  const partes = ['%PDF-1.4\n'];
  objetos.forEach((cuerpo, i) => partes.push(`${i + 1} 0 obj\n${cuerpo}\nendobj\n`));
  partes.push('trailer\n<< /Root 1 0 R /Size 8 >>\n%%EOF\n');
  return Buffer.from(partes.join(''), 'latin1');
}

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
  if (!HAY_NAVEGADOR) return t.skip(SIN_NAVEGADOR);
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
  if (!HAY_NAVEGADOR) return t.skip(SIN_NAVEGADOR);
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
  if (!HAY_NAVEGADOR) return t.skip(SIN_NAVEGADOR);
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

test('el botón pdf baja un PDF A4 de verdad (no abre el diálogo)', async (t) => {
  if (!HAY_NAVEGADOR) return t.skip(SIN_NAVEGADOR);
  const cwd = proyecto();
  const { instance, base } = await startServer({ cwd });
  try {
    const r = await medir(
      base,
      `(async () => {
        const ex = await import('/explorer.js');
        await ex.openFilePreview('nota.md', 'nota.md', 0);
        const bajado = await ex.exportFilePreviewPdf();
        return {
          visible: !document.querySelector('#file-pdf').hidden,
          nombre: bajado?.name ?? '',
          bytes: bajado?.size ?? 0,
          status: document.querySelector('#explorer-status')?.textContent ?? '',
        };
      })()`
    );
    assert.equal(r.visible, true, 'el botón pdf está a la vista');
    assert.equal(r.nombre, 'nota.pdf', 'se baja con el nombre del archivo abierto');
    assert.ok(r.bytes > 1000, `el archivo tiene contenido: ${r.bytes} bytes`);
    assert.match(r.status, /PDF descargado: nota\.pdf/, `el visor avisa la descarga: ${r.status}`);
  } finally {
    await instance.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('el PDF sale en A4 (210x297 mm)', async (t) => {
  if (!HAY_NAVEGADOR) return t.skip(SIN_NAVEGADOR);
  const cwd = proyecto();
  const { instance, base } = await startServer({ cwd });
  try {
    const html = [
      '<!doctype html><html><head><meta charset="utf-8"><title>nota</title>',
      '<style>@page { margin: 14mm; } body { margin: 0; font: 12pt sans-serif; }</style>',
      '</head><body><h1>Libro de ventas</h1></body></html>',
    ].join('');
    const res = await fetch(`${base}/api/files/pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ html, name: 'nota.pdf' }),
    });
    assert.equal(res.status, 200, 'el PDF se genera');
    assert.match(res.headers.get('content-type') ?? '', /application\/pdf/);
    assert.match(res.headers.get('content-disposition') ?? '', /nota\.pdf/, 'el nombre viaja en la descarga');
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(bytes.subarray(0, 5).toString('latin1'), '%PDF-', 'es un PDF de verdad');
    // A4 = 210 x 297 mm = 595,28 x 841,89 pt.
    const caja = /\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/.exec(bytes.toString('latin1'));
    assert.ok(caja, 'el PDF declara su MediaBox');
    assert.ok(Math.abs(Number(caja[1]) - 595.28) < 2, `ancho A4: ${caja[1]} pt`);
    assert.ok(Math.abs(Number(caja[2]) - 841.89) < 2, `alto A4: ${caja[2]} pt`);
  } finally {
    await instance.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('un pdf se dibuja con pdf.js y se pasan las paginas', async (t) => {
  if (!HAY_NAVEGADOR) return t.skip(SIN_NAVEGADOR);
  const cwd = proyecto();
  writeFileSync(path.join(cwd, 'manual.pdf'), pdfMinimo());
  const { instance, base } = await startServer({ cwd });
  try {
    const r = await medir(
      base,
      `(async () => {
        const ex = await import('/explorer.js');
        const canvas = document.querySelector('#pdf-canvas');
        const status = document.querySelector('#pdf-status');
        // Espera a que el canvas tenga dibujo (pdf.js es asincronico).
        const listo = async () => {
          for (let i = 0; i < 100; i += 1) {
            if (canvas.width > 0 && canvas.height > 0 && status.textContent !== 'cargando…' && status.textContent !== 'dibujando…') return true;
            await new Promise((r) => setTimeout(r, 100));
          }
          return false;
        };
        // Pixeles oscuros del canvas: el texto de la pagina (hoja blanca + tinta).
        const tinta = () => {
          const datos = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
          let oscuros = 0;
          let total = 0;
          for (let i = 0; i < datos.length; i += 4) {
            total += 1;
            if (datos[i] < 100 && datos[i + 1] < 100 && datos[i + 2] < 100) oscuros += 1;
          }
          return { oscuros, total, muestra: oscuros / total };
        };
        await ex.openFilePreview('manual.pdf', 'manual.pdf', 0);
        const dibujada = await listo();
        const primera = { pagina: document.querySelector('#pdf-page').textContent, ...tinta() };
        const prevDeshabilitado = document.querySelector('#pdf-prev').disabled;
        const vendor = await fetch('/vendor/pdfjs/pdf.min.mjs');
        const worker = await fetch('/vendor/pdfjs/pdf.worker.min.mjs');
        // Pasar de pagina: cambia el renglon dibujado y el contador.
        canvas.getContext('2d').fillStyle = '#fff';
        document.querySelector('#pdf-next').click();
        await new Promise((r) => setTimeout(r, 300));
        const cambio = await listo();
        const segunda = { pagina: document.querySelector('#pdf-page').textContent, ...tinta() };
        return {
          abierto: Boolean(document.querySelector('#file-modal')?.open),
          titulo: document.querySelector('#file-title')?.textContent ?? '',
          meta: document.querySelector('#file-meta')?.textContent ?? '',
          stage: !document.querySelector('#file-pdf-stage').hidden,
          alto: Math.round(document.querySelector('#file-pdf-stage').getBoundingClientRect().height),
          canvasAlto: canvas.height,
          canvasAncho: canvas.width,
          dibujada,
          cambio,
          status: status.textContent,
          primera,
          segunda,
          prevDeshabilitado,
          nextDeshabilitado: document.querySelector('#pdf-next').disabled,
          codeOculto: document.querySelector('#file-code').hidden,
          tabsOcultas: document.querySelector('#file-tabs').hidden,
          descargar: !document.querySelector('#file-download').hidden,
          imprimirOculto: document.querySelector('#file-print').hidden,
          pdfOculto: document.querySelector('#file-pdf').hidden,
          vendorTipo: vendor.headers.get('content-type'),
          vendorStatus: vendor.status,
          workerStatus: worker.status,
        };
      })()`
    );
    assert.equal(r.abierto, true, 'el visor se abre para un pdf');
    assert.equal(r.titulo, 'manual.pdf');
    assert.match(r.meta, /pdf/);
    assert.equal(r.stage, true, 'el visor del pdf esta a la vista');
    assert.ok(r.alto > 200, `el visor tiene alto de verdad: ${r.alto}`);
    assert.equal(r.dibujada, true, 'pdf.js termina de dibujar (no queda en "cargando")');
    assert.equal(r.status, '', `sin error en la barra: ${r.status}`);
    assert.ok(r.canvasAncho > 200 && r.canvasAlto > 200, `el canvas tiene tamaño: ${r.canvasAncho}x${r.canvasAlto}`);
    assert.ok(r.primera.muestra > 0.0005, `la pagina 1 dibuja tinta (${(r.primera.muestra * 100).toFixed(2)}%)`);
    assert.equal(r.primera.pagina, '1 / 2', 'el contador arranca en la pagina 1 de 2');
    assert.equal(r.prevDeshabilitado, true, 'no hay pagina anterior en la 1');
    assert.equal(r.cambio, true, 'la segunda pagina se dibuja');
    assert.equal(r.segunda.pagina, '2 / 2', 'el contador avanza');
    assert.ok(r.segunda.muestra > 0.0005, `la pagina 2 dibuja tinta (${(r.segunda.muestra * 100).toFixed(2)}%)`);
    assert.equal(r.nextDeshabilitado, true, 'no hay pagina siguiente en la ultima');
    assert.equal(r.codeOculto, true, 'la pestaña de codigo no aplica a un pdf');
    assert.equal(r.tabsOcultas, true);
    assert.equal(r.descargar, true, 'descargar sigue a mano');
    assert.equal(r.imprimirOculto, true, 'un pdf no se imprime desde la vista previa');
    assert.equal(r.pdfOculto, true, 'ni se exporta a pdf');
    assert.equal(r.vendorStatus, 200, 'el server sirve pdf.js vendorizado');
    assert.match(r.vendorTipo ?? '', /javascript/, 'y con su MIME de modulo');
    assert.equal(r.workerStatus, 200, 'y tambien el worker');
  } finally {
    await instance.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('imprimir arma el marco oculto con la vista previa adentro', async (t) => {
  if (!HAY_NAVEGADOR) return t.skip(SIN_NAVEGADOR);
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
