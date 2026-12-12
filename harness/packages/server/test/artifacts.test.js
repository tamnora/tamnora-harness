// Artefactos del chat: el agente pega un SVG o un HTML y la consola lo
// renderiza en el mensaje.
//
// La parte pura (el saneado del SVG y la data URL) se testea en node; el
// render en el DOM necesita un navegador: se abre la consola de verdad y se
// dibuja un mensaje con un bloque `svg` y otro `html`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { artifactKind, artifactLang, externalDocument, sanitizeHtml, sanitizeSvg, svgDataUrl } from '../public/artifacts.js';
import { findBrowserPath, captureScreenshot } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());

test('el lenguaje del bloque decide que artefacto es', () => {
  assert.equal(artifactKind('svg'), 'svg');
  assert.equal(artifactKind('SVG'), 'svg');
  assert.equal(artifactKind('svg+xml'), 'svg');
  assert.equal(artifactKind('html'), 'html');
  assert.equal(artifactKind('htm'), 'html');
  assert.equal(artifactKind('js'), null);
  assert.equal(artifactKind(''), null);
  assert.equal(artifactKind(null), null);
});

test('el visor resalta cada artefacto con su lenguaje', () => {
  assert.equal(artifactLang('svg'), 'xml');
  assert.equal(artifactLang('html'), 'html');
  assert.equal(artifactLang(null), '');
  assert.equal(artifactLang('js'), '');
});

test('el saneado del SVG le saca lo que puede ejecutar codigo', () => {
  const sucio = `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">
    <script>alert(2)</script>
    <foreignObject><body>hola</body></foreignObject>
    <a href="javascript:alert(3)">x</a>
    <set attributeName="onmouseover" to="alert(4)" />
    <rect width="10" height="10" fill="red" />
  </svg>`;
  const limpio = sanitizeSvg(sucio);
  assert.ok(!/<script/i.test(limpio), limpio);
  assert.ok(!/onload\s*=/i.test(limpio), limpio);
  assert.ok(!/foreignObject/i.test(limpio), limpio);
  assert.ok(!/javascript:/i.test(limpio), limpio);
  assert.ok(!/<set\b/i.test(limpio), limpio);
  // El dibujo se conserva.
  assert.match(limpio, /<rect[^>]*fill="red"/);
});

test('la data URL del SVG es una imagen (dentro de un <img> es inerte)', () => {
  const url = svgDataUrl('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>');
  assert.ok(url.startsWith('data:image/svg+xml;base64,'), url.slice(0, 40));
  const b64 = url.slice('data:image/svg+xml;base64,'.length);
  assert.match(Buffer.from(b64, 'base64').toString('utf8'), /<rect\/>/);
});

test('el HTML que se abre fuera no lleva scripts ni manejadores', () => {
  const limpio = sanitizeHtml('<p onclick="alert(1)">hola</p><script>alert(2)</script><a href="javascript:alert(3)">x</a>');
  assert.ok(!/<script/i.test(limpio), limpio);
  assert.ok(!/onclick/i.test(limpio), limpio);
  assert.ok(!/javascript:/i.test(limpio), limpio);
  assert.match(limpio, /<p>hola<\/p>/);
});

test('abrir fuera de la consola deja el artefacto dentro de un sandbox', () => {
  const html = externalDocument({ kind: 'html', code: '<p>hola</p><script>alert(1)</script>' });
  assert.match(html, /<iframe sandbox="allow-scripts"/);
  assert.ok(!/<script/i.test(html), html);
  assert.ok(!/<p>hola<\/p>/.test(html), 'el cuerpo va escapado dentro de srcdoc');
  assert.match(html, /srcdoc="&lt;p&gt;hola&lt;\/p&gt;"/);

  // Aunque el saneado fallara, el iframe sigue siendo de origen opaco.
  const svg = externalDocument({ kind: 'svg', code: '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect/></svg>' });
  assert.match(svg, /data:image\/svg\+xml/);
  assert.ok(!/onload/i.test(svg), svg);
  assert.ok(!/<script/i.test(svg), svg);

  // Un cierre de atributo en el código no puede salirse del srcdoc.
  const evil = externalDocument({ kind: 'html', code: '"><img src=x onerror=alert(1)>' });
  assert.ok(!/"><img/.test(evil), evil);
  assert.equal(externalDocument({ kind: null, code: 'x' }), null);
});

test('un svg con acentos se codifica bien (utf-8, no latin1)', () => {
  const url = svgDataUrl('<svg xmlns="http://www.w3.org/2000/svg"><text>ñandú</text></svg>');
  const b64 = url.slice('data:image/svg+xml;base64,'.length);
  assert.match(Buffer.from(b64, 'base64').toString('utf8'), /ñandú/);
});

const RENDER = `(async () => {
  const md = await import('/markdown.js');
  const art = await import('/artifacts.js');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="red"/></svg>';
  const div = document.createElement('div');
  div.innerHTML = md.renderMarkdown('antes\\n\\n\`\`\`svg\\n' + svg + '\\n\`\`\`\\n\\ndespues\\n\\n\`\`\`html\\n<p>hola</p>\\n\`\`\`');
  document.body.appendChild(div);
  const count = art.enhanceArtifacts(div);
  const img = div.querySelector('.artifact[data-kind="svg"] img.artifact-img');
  const frame = div.querySelector('.artifact[data-kind="html"] iframe.artifact-frame');
  const out = {
    count,
    imgSrc: img ? img.getAttribute('src').slice(0, 30) : null,
    frameSandbox: frame ? frame.getAttribute('sandbox') : null,
    frameDoc: frame ? frame.getAttribute('srcdoc') : null,
    sourceVisible: Boolean(div.querySelector('.artifact-source pre code')),
    textoSigue: div.textContent.includes('antes') && div.textContent.includes('despues'),
  };
  div.remove();
  return out;
})()`;

test(
  'la consola renderiza los bloques svg y html del chat',
  { skip: HAY_NAVEGADOR ? false : 'sin navegador headless', timeout: 60000 },
  async () => {
    const { instance, base } = await startServer();
    try {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 900,
        height: 700,
        waitMs: 300,
        timeoutMs: 30000,
        preScript: RENDER,
      });
      const r = shot.preScriptResult;
      assert.ok(r, 'el script no devolvio resultado');
      assert.equal(r.count, 2, JSON.stringify(r));
      assert.ok(r.imgSrc?.startsWith('data:image/svg+xml;base64,'), r.imgSrc);
      assert.equal(r.frameSandbox, 'allow-scripts');
      assert.match(r.frameDoc ?? '', /<p>hola<\/p>/);
      assert.ok(r.sourceVisible, 'el codigo queda accesible');
      assert.ok(r.textoSigue, 'el texto del mensaje no se pierde');
      // La CSP de la consola no puede bloquear el preview (frame-src).
      const ruido = /favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i;
      const reales = shot.consoleErrors.filter((e) => !ruido.test(e.text ?? ''));
      assert.deepEqual(reales.map((e) => e.text), [], 'errores de consola al renderizar');
    } finally {
      await instance.close();
    }
  },
);

const VIEWER = `(async () => {
  const md = await import('/markdown.js');
  const art = await import('/artifacts.js');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" onload="alert(1)"><rect width="40" height="40" fill="red"/></svg>';
  const html = '<p onclick="alert(1)">hola</p><script>alert(2)</script>';
  const div = document.createElement('div');
  div.innerHTML = md.renderMarkdown(
    '\`\`\`svg\\n' + svg + '\\n\`\`\`\\n\\n\`\`\`html\\n' + html + '\\n\`\`\`\\n\\n\`\`\`js\\nconst x = 1;\\n\`\`\`'
  );
  document.body.appendChild(div);
  art.enhanceArtifacts(div);

  const out = { ampliar: div.querySelectorAll('.code-open').length };
  const ver = [...div.querySelectorAll('.artifact[data-kind="html"] .artifact-btn')].find((b) => b.textContent === 'ver');
  ver.click();
  const modal = document.getElementById('viewer-modal');
  const frame = document.getElementById('viewer-frame');
  out.abierto = modal.open;
  out.titulo = document.getElementById('viewer-title').textContent;
  out.previewOcupa = !document.getElementById('viewer-stage').hidden;
  out.codigoOculto = document.getElementById('viewer-code').hidden;
  out.frameSandbox = frame.getAttribute('sandbox');
  out.frameDoc = frame.getAttribute('srcdoc');

  document.getElementById('viewer-tab-code').click();
  out.codigoVisible = !document.getElementById('viewer-code').hidden;
  out.gutter = document.getElementById('viewer-gutter').textContent;
  out.resaltado = document.getElementById('viewer-source').innerHTML.includes('tok-');

  document.getElementById('viewer-close').click();
  out.cerrado = !modal.open;

  // Un bloque que no es artefacto se abre igual, sin pestañas de preview.
  div.querySelectorAll('.code-block')[2].querySelector('.code-open').click();
  out.jsTitulo = document.getElementById('viewer-title').textContent;
  out.jsPreviewOculta = document.getElementById('viewer-tab-preview').hidden;
  out.jsCodigoVisible = !document.getElementById('viewer-code').hidden;
  modal.close();
  div.remove();
  return out;
})()`;

test(
  'el visor abre el artefacto en un modal con código y vista previa',
  { skip: HAY_NAVEGADOR ? false : 'sin navegador headless', timeout: 60000 },
  async () => {
    const { instance, base } = await startServer();
    try {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 900,
        height: 700,
        waitMs: 300,
        timeoutMs: 30000,
        preScript: VIEWER,
      });
      const r = shot.preScriptResult;
      assert.ok(r, 'el script no devolvio resultado');
      assert.equal(r.ampliar, 3, 'cada bloque de código tiene su botón ampliar');
      assert.equal(r.abierto, true);
      assert.equal(r.titulo, 'HTML');
      assert.equal(r.previewOcupa, true);
      assert.equal(r.codigoOculto, true);
      assert.equal(r.frameSandbox, 'allow-scripts');
      assert.ok(!/<script/i.test(r.frameDoc ?? ''), r.frameDoc);
      assert.ok(!/onclick/i.test(r.frameDoc ?? ''), r.frameDoc);
      assert.match(r.frameDoc ?? '', /<p>hola<\/p>/);
      assert.equal(r.codigoVisible, true);
      assert.match(r.gutter, /^1$/);
      assert.equal(r.resaltado, true);
      assert.equal(r.cerrado, true);
      assert.equal(r.jsTitulo, 'js');
      assert.equal(r.jsPreviewOculta, true);
      assert.equal(r.jsCodigoVisible, true);
      const ruido = /favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i;
      const reales = shot.consoleErrors.filter((e) => !ruido.test(e.text ?? ''));
      assert.deepEqual(reales.map((e) => e.text), [], 'errores de consola al abrir el visor');
    } finally {
      await instance.close();
    }
  },
);
