// Artefactos multiarchivo: un mensaje con html + css (+ js) se ve como una página,
// con una pestaña por archivo. El parseo y el armado del documento son puros; el
// botón y el visor se prueban en la consola de verdad.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureScreenshot, findBrowserPath } from '../../core/src/browser/index.js';
import { bundleFromBlocks, bundleLang, bundleStyle } from '../public/artifactBundle.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());

const HTML = '<h1 class="titulo">Hola</h1>\n<p>Texto</p>';
const CSS = '.titulo { color: #d9704a; }';
const JS = 'document.querySelector("h1").textContent = "otro";';

test('los lenguajes se normalizan (htm → html, javascript → js)', () => {
  assert.equal(bundleLang('HTML'), 'html');
  assert.equal(bundleLang(' htm '), 'html');
  assert.equal(bundleLang('javascript'), 'js');
  assert.equal(bundleLang('mjs'), 'js');
  assert.equal(bundleLang('CSS'), 'css');
  assert.equal(bundleLang('python'), null);
  assert.equal(bundleLang(''), null);
});

test('un mensaje con html y css arma dos archivos con nombre', () => {
  const bundle = bundleFromBlocks([
    { lang: 'html', code: HTML },
    { lang: 'css', code: CSS },
    { lang: 'bash', code: 'npm run dev' },
  ]);
  assert.ok(bundle);
  assert.deepEqual(
    bundle.files.map((f) => [f.name, f.lang, f.type]),
    [
      ['index.html', 'html', 'text/html'],
      ['styles.css', 'css', 'text/css'],
    ]
  );
  assert.equal(bundle.files[0].code, HTML);
  assert.equal(bundle.css, CSS);
});

test('html + css + js son tres pestañas y el js se lee, no se inyecta', () => {
  const bundle = bundleFromBlocks([
    { lang: 'html', code: HTML },
    { lang: 'css', code: CSS },
    { lang: 'js', code: JS },
  ]);
  assert.equal(bundle.files.length, 3);
  assert.deepEqual(bundle.files.map((f) => f.name), ['index.html', 'styles.css', 'app.js']);
  // El bundle guarda html y css por separado: la vista previa los une saneados y
  // el js queda solo como archivo para leer (el saneador dropea `script`).
  assert.equal(bundle.html, HTML);
  assert.equal(bundle.css, CSS);
  assert.equal(bundle.js, JS);
});

test('un solo bloque no es bundle: ya se lee bien en el visor de siempre', () => {
  assert.equal(bundleFromBlocks([{ lang: 'html', code: HTML }]), null);
  assert.equal(bundleFromBlocks([]), null);
  assert.equal(bundleFromBlocks(null), null);
  // Dos bloques del mismo lenguaje tampoco: es un archivo, no un bundle.
  assert.equal(bundleFromBlocks([
    { lang: 'css', code: CSS },
    { lang: 'css', code: 'body { margin: 0; }' },
  ]), null);
  // Los bloques vacios no cuentan.
  assert.equal(bundleFromBlocks([{ lang: 'html', code: '   ' }, { lang: 'css', code: CSS }]), null);
});

test('dos bloques del mismo lenguaje se unen en un solo archivo', () => {
  const bundle = bundleFromBlocks([
    { lang: 'html', code: HTML },
    { lang: 'css', code: CSS },
    { lang: 'css', code: 'body { margin: 0; }' },
  ]);
  assert.equal(bundle.files.length, 2);
  assert.match(bundle.files[1].code, /#d9704a[\s\S]*margin: 0/);
});

test('el CSS que va al `<style>` no puede cerrarlo e inyectar markup', () => {
  const estilo = bundleStyle('p { color: red }</style><img src=x onerror=alert(1)>');
  assert.equal((estilo.match(/<\/style>/gi) ?? []).length, 0, 'quedó un cierre de style');
  assert.match(estilo, /<\\\/style>/);
  assert.equal(bundleStyle(null), '');
  assert.equal(bundleStyle('.a { color: red }'), '.a { color: red }');
});

/** Un mensaje con los tres bloques: el botón `página`, el visor y sus pestañas. */
const RECORRIDO = `(async () => {
  const { enhanceArtifacts, openBundleViewer } = await import('/artifacts.js');
  const { renderMarkdown } = await import('/markdown.js');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const host = document.createElement('div');
  host.className = 'md';
  host.innerHTML = renderMarkdown(
    ['\`\`\`html\\n<h1 class="titulo">Hola</h1>\\n\`\`\`',
     '\`\`\`css\\n.titulo { color: rgb(217, 112, 74); }\\n\`\`\`',
     '\`\`\`js\\ndocument.title = "x";\\n\`\`\`'].join('\\n\\n')
  );
  document.body.appendChild(host);
  enhanceArtifacts(host);

  const out = {
    boton: Boolean(host.querySelector('.code-bundle')),
    etiqueta: host.querySelector('.code-bundle')?.textContent ?? null,
  };
  host.querySelector('.code-bundle').click();
  await wait(300);

  const modal = document.querySelector('#viewer-modal');
  const files = [...modal.querySelectorAll('#viewer-files .viewer-tab')];
  out.abierto = modal.open;
  out.titulo = document.querySelector('#viewer-title').textContent;
  out.archivos = files.map((f) => f.textContent);
  out.activa = files.find((f) => f.classList.contains('is-active'))?.textContent ?? null;
  out.vistaPrevia = !document.querySelector('#viewer-stage').hidden;
  const frame = document.querySelector('#viewer-frame');
  out.tieneCss = frame.srcdoc.includes('rgb(217, 112, 74)');
  out.tieneHtml = frame.srcdoc.includes('Hola');
  out.tieneJs = /<script/i.test(frame.srcdoc);

  // Pestaña por archivo: elegir styles.css cambia el codigo de la vista de codigo.
  files[1].click();
  await wait(150);
  out.activaCss = [...modal.querySelectorAll('#viewer-files .viewer-tab')]
    .find((f) => f.classList.contains('is-active'))?.textContent ?? null;
  document.querySelector('#viewer-tab-code').click();
  await wait(150);
  out.codigoCss = document.querySelector('#viewer-source').textContent.trim();
  out.meta = document.querySelector('#viewer-meta').textContent;
  out.errores = 0;
  return out;
})()`;

test(
  'el mensaje con html + css + js suma «página» y el visor los muestra con pestañas',
  { skip: HAY_NAVEGADOR ? false : 'sin navegador headless', timeout: 90000 },
  async () => {
    const { instance, base } = await startServer();
    try {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 1280,
        height: 900,
        waitMs: 300,
        timeoutMs: 40000,
        preScript: RECORRIDO,
      });
      const r = shot.preScriptResult;
      assert.ok(r, 'el recorrido no devolvio resultado');

      assert.equal(r.boton, true, 'falta el botón «página»');
      assert.equal(r.etiqueta, 'página');
      assert.equal(r.abierto, true, 'el visor no se abrió');
      assert.equal(r.titulo, 'página');
      assert.deepEqual(r.archivos, ['index.html', 'styles.css', 'app.js']);
      assert.equal(r.activa, 'index.html');
      assert.equal(r.vistaPrevia, true, 'arranca en la vista previa');

      // La vista previa lleva el CSS y el HTML, y no ejecuta el JS.
      assert.equal(r.tieneCss, true, 'la vista previa no aplicó el CSS');
      assert.equal(r.tieneHtml, true);
      assert.equal(r.tieneJs, false, 'el JS no debe inyectarse');

      // Una pestaña por archivo.
      assert.equal(r.activaCss, 'styles.css');
      assert.match(r.codigoCss, /color: rgb\(217, 112, 74\)/);
      assert.match(r.meta, /3 archivos · styles\.css/);

      const ruido = /favicon|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION|Failed to load resource/i;
      const errores = shot.consoleErrors.filter((e) => !ruido.test(e.text ?? ''));
      assert.deepEqual(errores.map((e) => e.text), []);
    } finally {
      await instance.close();
    }
  }
);
