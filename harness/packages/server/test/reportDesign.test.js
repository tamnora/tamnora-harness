// El informe de una corrida se lee en el panel y en la ventana de lectura
// (#run-modal), y se exporta a PDF. Estos son los rasgos del diseno que se
// rompen en silencio al tocar el CSS: la letra del informe de gestion (sans
// Segoe UI, titulos en azul con filete), la jerarquia de titulos, la medida de
// lectura, la ficha de datos como grilla y las tablas con la cabecera en azul.
// Se abre la consola en un navegador de verdad y se miden los estilos
// computados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureScreenshot } from '../../core/src/browser/index.js';
import { HAY_NAVEGADOR, SIN_NAVEGADOR, startServer } from './helpers.js';

// Un informe con la forma que dejan las tareas: titular, ficha de datos en un
// parrafo con etiquetas en negrita, secciones, lista, cita, tabla y un parrafo
// con una negrita que NO es etiqueta (ese tiene que quedar como parrafo).
const REPORTE = [
  '# Informe diario de ciberseguridad',
  '',
  '**Fecha:** 17/12/2026 **Período analizado:** 15/12/2026 12:00 UTC – 17/12/2026 12:00 UTC ' +
    '**Hora de referencia:** ~12:00 UTC 17/12/2026 (del `lastBuildDate` del feed de Node y del aviso de GitHub) ' +
    '· **Corte anterior:** 16/12/2026 12:01 UTC **Proyecto inspeccionado:** tamnora-harness v0.30.5',
  '',
  '## Resumen ejecutivo',
  '',
  '- Vulnerabilidades nuevas (verificadas una a una): **13**',
  '- Vulnerabilidades críticas: **4**',
  '',
  '> **Solape con el corte anterior.** Lo publicado antes del corte ya se cubrió ayer.',
  '',
  '## ALERTAS DEL PROYECTO',
  '',
  'No se detectaron vulnerabilidades confirmadas que afecten a las dependencias inspeccionadas del proyecto.',
  '',
  '**Uno:** texto con **negrita** suelta que no es etiqueta.',
  '',
  '| COMPROBACIÓN | RESULTADO |',
  '| --- | --- |',
  '| `pnpm audit` | 0 críticas |',
  '| revisión de dependencias | 0 avisos |',
  '',
  '---',
].join('\n');

const GUION = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const root = document.documentElement;
  for (let i = 0; i < 600; i += 1) {
    if (root.dataset.boot === 'ok') break;
    await wait(50);
  }
  const settings = await import('/settings.js');
  const run = {
    id: 'r1',
    scheduleId: 's1',
    startedAt: new Date(2026, 11, 17, 9, 5).toISOString(),
    status: 'ok',
    durationMs: 102000,
    tokens: 486300,
    rounds: 8,
    report: ${JSON.stringify(REPORTE)},
  };
  settings.setReport(run);
  settings.openRunReader(run);
  await wait(250);

  const body = document.getElementById('run-modal-body');
  const modal = document.getElementById('run-modal');
  const style = (node) => getComputedStyle(node);
  const dl = body.querySelector('dl.report-meta');
  const prose = [...body.querySelectorAll('p')].find((p) => !p.closest('blockquote, table, .code-block'));
  const table = body.querySelector('table');
  const code = body.querySelector('code');
  const th = body.querySelector('thead th');
  const pdf = settings.reportPdfHtml(run, { taskName: 'Informe diario de ciberseguridad', when: '17/12 · 09:05' });
  return JSON.stringify({
    boot: root.dataset.boot,
    ficha: dl
      ? { labels: [...dl.querySelectorAll('dt')].map((n) => n.textContent), values: dl.querySelectorAll('dd').length }
      : null,
    fichaEnPanel: document.querySelectorAll('#schedule-report dl.report-meta').length,
    fichaComoParrafo: [...body.querySelectorAll('p')].some((p) => p.textContent.startsWith('Fecha:')),
    negritaSuelta: [...body.querySelectorAll('p')].some((p) => p.textContent.includes('no es etiqueta')),
    capitular: body.querySelectorAll('p.lead').length,
    bodyFont: style(body).fontFamily,
    h1Font: style(body.querySelector('h1')).fontFamily,
    h1: parseFloat(style(body.querySelector('h1')).fontSize),
    h2: parseFloat(style(body.querySelector('h2')).fontSize),
    h1Align: style(body.querySelector('h1')).textAlign,
    h2Align: style(body.querySelector('h2')).textAlign,
    h1Rule: parseFloat(style(body.querySelector('h1')).borderBottomWidth),
    proseWidth: Math.round(prose.getBoundingClientRect().width),
    proseLeft: Math.round(prose.getBoundingClientRect().left),
    fichaLeft: dl ? Math.round(dl.getBoundingClientRect().left) : null,
    bodyWidth: Math.round(body.clientWidth),
    modalWidth: Math.round(modal.getBoundingClientRect().width),
    tableFont: table ? style(table).fontFamily : null,
    thBg: th ? style(th).backgroundColor : null,
    thFg: th ? style(th).color : null,
    wrapOverflow: body.querySelector('.table-wrap') ? style(body.querySelector('.table-wrap')).overflowX : null,
    codeBg: code ? style(code).backgroundColor : null,
    headerRule: style(modal.querySelector('.modal-card > .row.between')).borderBottomWidth,
    pdfBoton: Boolean(document.getElementById('run-modal-pdf')),
    pdf: {
      doc: /^<!doctype html>/i.test(pdf) && pdf.includes('<h1'),
      page: pdf.includes('@page { size: A4'),
      ficha: pdf.includes('class="report-meta"'),
      hoja: pdf.includes('background: #fff') || pdf.includes('body { margin: 0; font-family'),
      tinta: pdf.includes('#0f2b46'),
      nombre: settings.reportPdfName('Informe diario de ciberseguridad', run.startedAt),
      vetado: pdf.includes('unsafe-inline'),
    },
    pdfVacio: settings.reportPdfHtml({ id: 'r2', status: 'error', error: 'se corto' }),
  });
})()`;

test(
  'el informe: letra de informe de gestion, jerarquia, medida, ficha en grilla, tablas y PDF A4',
  { skip: HAY_NAVEGADOR ? false : SIN_NAVEGADOR, timeout: 90000 },
  async () => {
    const { instance, base } = await startServer();
    try {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 1280,
        height: 1000,
        waitMs: 300,
        timeoutMs: 30000,
        preScript: GUION,
      });
      assert.ok(shot.preScriptResult, 'el script no devolvio resultado');
      const r = JSON.parse(shot.preScriptResult);
      assert.equal(r.boot, 'ok', 'la consola no termino de arrancar');

      // 1. La ficha de datos (`Fecha: …`) es una grilla etiqueta/valor, tanto en
      //    el panel como en la ventana, y ya no queda como parrafo corrido.
      assert.deepEqual(r.ficha?.labels, [
        'Fecha',
        'Período analizado',
        'Hora de referencia',
        'Corte anterior',
        'Proyecto inspeccionado',
      ]);
      assert.equal(r.ficha.values, 5);
      assert.equal(r.fichaEnPanel, 1, 'el panel dibuja la misma ficha');
      assert.equal(r.fichaComoParrafo, false, 'la ficha no quedo como parrafo');

      // 2. Una negrita que no es etiqueta deja el parrafo como estaba.
      assert.equal(r.negritaSuelta, true, 'no se convirtio un parrafo con prosa');

      // 3. La letra es la del informe de gestion: sans (Segoe UI), no la serif
      //    de la consola, y sin capitular.
      assert.match(r.bodyFont, /Segoe UI/, 'el informe usa la sans del informe de gestion');
      assert.match(r.h1Font, /Segoe UI/, 'los titulos tambien');
      assert.ok(!/Baskerville/.test(r.bodyFont), 'el informe no hereda la serif de la consola');
      assert.equal(r.capitular, 0, 'el informe no lleva capitular');

      // 4. Jerarquia: el titular manda, con filete, y las secciones van a la
      //    izquierda como en el documento impreso.
      assert.ok(r.h1 > r.h2 * 1.35, `el titular (${r.h1}) tiene que superar a la seccion (${r.h2})`);
      assert.equal(r.h1Align, 'start', 'el titular va a la izquierda');
      assert.equal(r.h2Align, 'start', 'la sección va a la izquierda');
      assert.ok(r.h1Rule >= 2, `el titular lleva filete abajo (${r.h1Rule}px)`);

      // 5. Medida de lectura: la caja de una A4 con margenes de 16 mm, ni mas
      //    ancha ni mas angosta.
      assert.ok(r.proseWidth <= 700, `la columna de lectura mide ${r.proseWidth}px`);
      assert.ok(r.proseWidth > 500, `la columna de lectura quedo demasiado angosta: ${r.proseWidth}px`);
      assert.ok(r.proseWidth < r.bodyWidth, 'la prosa es mas angosta que el cuerpo');
      assert.ok(r.modalWidth <= 900, `la ventana mide ${r.modalWidth}px`);

      // 5b. La ficha cae en la misma columna que la prosa (nada de quedar pegada
      //     a la izquierda mientras el texto va centrado).
      assert.ok(
        Math.abs(r.fichaLeft - r.proseLeft) <= 1,
        `la ficha arranca en ${r.fichaLeft} y la prosa en ${r.proseLeft}`
      );

      // 6. La tabla es dato: la cabecera en azul con el texto del papel, filas
      //    con scroll propio y el codigo en linea con fondo.
      assert.match(r.tableFont, /Segoe UI/, 'la tabla usa la sans del informe');
      assert.match(r.thBg, /^rgb\((63, 110, 166|127, 168, 220)\)$/, `la cabecera de la tabla va en azul: ${r.thBg}`);
      assert.notEqual(r.thFg, r.thBg, 'el texto de la cabecera no se pierde en el fondo');
      assert.equal(r.wrapOverflow, 'auto');
      assert.notEqual(r.codeBg, 'rgba(0, 0, 0, 0)');

      // 7. La cabecera de la ventana queda separada del informe.
      assert.equal(r.headerRule, '1px');

      // 8. El PDF: boton en la ventana de lectura y documento A4 con el papel
      //    del informe (azul marino, hoja blanca, la ficha ya armada).
      assert.equal(r.pdfBoton, true, 'falta el boton de PDF en la ventana de lectura');
      assert.equal(r.pdf.doc, true, 'el documento del PDF no sale del informe');
      assert.equal(r.pdf.page, true, 'el PDF no declara hoja A4');
      assert.equal(r.pdf.ficha, true, 'el PDF no lleva la ficha en grilla');
      assert.equal(r.pdf.tinta, true, 'el PDF no usa el azul marino del informe');
      assert.equal(r.pdf.vetado, false, 'el documento no necesita scripts ni estilos sueltos');
      assert.equal(r.pdf.nombre, 'informe-diario-de-ciberseguridad-2026-12-17.pdf');
      assert.equal(r.pdfVacio, null, 'una corrida sin informe no arma documento');

      const ruido = /favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i;
      const reales = shot.consoleErrors.filter((e) => !ruido.test(e.text ?? ''));
      assert.deepEqual(reales.map((e) => e.text), [], 'errores de consola');
    } finally {
      await instance.close();
    }
  }
);
