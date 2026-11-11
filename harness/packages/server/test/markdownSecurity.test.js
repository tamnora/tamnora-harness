// Regresion de XSS del renderer de markdown. La consola mete su salida con
// `innerHTML`, asi que cualquier etiqueta o atributo que se cuele con texto del
// modelo (o de una pagina que el modelo leyo) se ejecutaria en la consola.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, highlight } from '../public/markdown.js';

/** Etiquetas HTML reales que quedaron en el resultado (no las escapadas). */
function tags(html) {
  return [...html.matchAll(/<\/?([a-z][a-z0-9]*)\b[^>]*>/gi)].map((m) => m[1].toLowerCase());
}

const PERMITIDAS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'em', 'code', 'a', 'ul', 'ol', 'li', 'hr', 'blockquote', 'pre', 'div', 'span', 'button', 'table', 'thead', 'tbody', 'tr', 'th', 'td']);

const PAYLOADS = [
  '<img src=x onerror=alert(1)>',
  '<svg/onload=alert(1)>',
  '<script>alert(1)</script>',
  '<iframe src="javascript:alert(1)"></iframe>',
  '<a href="javascript:alert(1)">x</a>',
  '"><img src=x onerror=alert(1)>',
  "'><script>alert(1)</script>",
  '</p><script>alert(1)</script>',
  '<details open ontoggle=alert(1)>',
  '<style>*{display:none}</style>',
];

test('ningun payload clasico deja etiquetas fuera de la lista permitida', () => {
  for (const payload of PAYLOADS) {
    for (const wrap of [(p) => p, (p) => `# ${p}`, (p) => `- ${p}`, (p) => `> ${p}`, (p) => `**${p}**`, (p) => `| ${p} |\n| --- |\n| ${p} |`]) {
      const html = renderMarkdown(wrap(payload));
      for (const tag of tags(html)) {
        assert.ok(PERMITIDAS.has(tag), `etiqueta <${tag}> inesperada con ${JSON.stringify(payload)} -> ${html}`);
      }
      assert.ok(!/<(script|img|svg|iframe|style|details)\b/i.test(html), `etiqueta peligrosa viva: ${html}`);
    }
  }
});

test('un payload dentro de un bloque de codigo y su lenguaje queda escapado', () => {
  for (const lang of ['js', 'html', 'css']) {
    const html = renderMarkdown('```' + lang + '\n<img src=x onerror=alert(1)><script>alert(1)</script>\n```');
    assert.ok(!/<img\b/i.test(html), html);
    assert.ok(!/<script\b/i.test(html), html);
    assert.match(html, /&lt;/);
  }
});

test('los enlaces solo salen para http(s) y no se pueden salir del atributo href', () => {
  for (const url of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<script>alert(1)</script>', 'vbscript:x', ' javascript:alert(1)']) {
    const html = renderMarkdown(`[click](${url})`);
    assert.ok(!/<a\b/i.test(html), `no deberia haber enlace para ${url}: ${html}`);
  }

  const html = renderMarkdown('[x](https://a.com/"onmouseover="alert(1))');
  assert.ok(!/\sonmouseover\s*=/i.test(html), `el atributo se escapo del href: ${html}`);
  const anchors = html.match(/<a\b[^>]*>/g) ?? [];
  for (const anchor of anchors) {
    const attrs = [...anchor.matchAll(/\s([a-z-]+)=/gi)].map((m) => m[1]);
    assert.deepEqual(attrs.sort(), ['href', 'rel', 'target'], anchor);
  }
});

test('las imagenes markdown no se pueden usar para inyectar atributos ni fuentes peligrosas', () => {
  for (const url of [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:x',
    '//evil.com/x.png',
    'file:///etc/passwd',
  ]) {
    const html = renderMarkdown(`![x](${url})`);
    assert.ok(!/<img\b/i.test(html), `no deberia haber imagen para ${url}: ${html}`);
  }

  // La fuente no se puede salir del atributo src.
  const html = renderMarkdown('![x](https://a.com/"onmouseover="alert(1))');
  assert.ok(!/\sonmouseover\s*=/i.test(html), `el atributo se escapo del src: ${html}`);
  const imgs = html.match(/<img\b[^>]*>/g) ?? [];
  assert.equal(imgs.length, 1, html);
  for (const img of imgs) {
    const attrs = [...img.matchAll(/\s([a-z-]+)=/gi)].map((m) => m[1]).sort();
    assert.deepEqual(attrs, ['alt', 'class', 'loading', 'referrerpolicy', 'src'], img);
    assert.ok(!/\son\w+\s*=/i.test(img), img);
  }
});

test('el nombre del lenguaje del fence no se interpreta como HTML', () => {
  const html = renderMarkdown('```<img src=x onerror=alert(1)>\ncodigo\n```');
  assert.ok(!/<img\b/i.test(html), html);
});

test('los marcadores internos del inline no se pueden forjar desde el texto', () => {
  const html = renderMarkdown('texto \uE0005\uE000 y `real`');
  assert.ok(!/undefined/.test(html), html);
});

test('highlight de html/css/js nunca devuelve etiquetas vivas', () => {
  for (const lang of ['html', 'xml', 'css', 'js', 'python', '']) {
    const out = highlight('<img src=x onerror=alert(1)> "</span><script>alert(1)</script>"', lang);
    assert.ok(!/<(img|script)\b/i.test(out), `${lang}: ${out}`);
    for (const tag of tags(out)) assert.equal(tag, 'span', `${lang}: ${out}`);
  }
});
