// Los enlaces del chat: una URL escrita en texto plano tiene que ser
// clickeable y abrirse en otra pestana (sin llevarse la conversacion).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, isSafeLinkUrl } from '../public/markdown.js';

/** Atributos de los `<a>` que arma el renderer: los mismos para todos. */
function attrsDe(html) {
  return [...html.matchAll(/<a\b([^>]*)>/g)].map((m) =>
    [...m[1].matchAll(/\s([a-z-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]])
  );
}

test('una URL suelta en el texto se vuelve enlace', () => {
  const html = renderMarkdown('La vista previa quedó en http://127.0.0.1:8000/index.html (servidor corriendo).');
  assert.match(html, /<a href="http:\/\/127\.0\.0\.1:8000\/index\.html"/);
  assert.match(html, />http:\/\/127\.0\.0\.1:8000\/index\.html<\/a>/);
  // La puntuacion que es de la frase no se come la URL.
  assert.ok(!html.includes('index.html.</a>'));
});

test('los enlaces abren en pestana nueva y con rel segura', () => {
  const html = renderMarkdown('mira https://ejemplo.com/x');
  const attrs = attrsDe(html);
  assert.equal(attrs.length, 1);
  assert.deepEqual(attrs[0].sort(), [
    ['href', 'https://ejemplo.com/x'],
    ['rel', 'noopener noreferrer'],
    ['target', '_blank'],
  ]);
});

test('una URL entre comillas simples tambien es clickeable', () => {
  const html = renderMarkdown('corriendo `http://127.0.0.1:8000/index.html`');
  assert.match(html, /<a href="http:\/\/127\.0\.0\.1:8000\/index\.html"/);
  assert.ok(!html.includes('<code>http://'));
});

test('www sin esquema se abre con https', () => {
  const html = renderMarkdown('fijate www.ejemplo.com.');
  assert.match(html, /href="https:\/\/www\.ejemplo\.com"/);
  assert.ok(!html.includes('ejemplo.com.</a>'));
});

test('el autolink no toca lo que ya es HTML ni las URLs de un enlace', () => {
  const html = renderMarkdown('[https://a.com](https://b.com)');
  const anchors = html.match(/<a\b[^>]*>/g) ?? [];
  assert.equal(anchors.length, 1);
  assert.match(anchors[0], /href="https:\/\/b\.com"/);
  // El texto del enlace no se vuelve un enlace dentro del enlace.
  assert.ok(!html.includes('<a href="https://a.com"'));

  const imagen = renderMarkdown('![alt](https://a.com/x.png)');
  assert.equal((imagen.match(/<a\b/g) ?? []).length, 0);
  assert.match(imagen, /src="https:\/\/a\.com\/x\.png"/);
});

test('solo http(s) se vuelven enlace', () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'file:///etc/passwd', 'vbscript:x']) {
    const html = renderMarkdown(`prueba ${url} y javascript:alert(2)`);
    assert.ok(!html.includes('<a '), `${url} -> ${html}`);
  }
  assert.equal(isSafeLinkUrl('https://a.com'), true);
  assert.equal(isSafeLinkUrl('javascript:alert(1)'), false);
  assert.equal(isSafeLinkUrl('http://'), false);
});

test('el texto de un enlace markdown conserva sus query params', () => {
  const html = renderMarkdown('[x](https://a.com/p?a=1&b=2)');
  assert.match(html, /href="https:\/\/a\.com\/p\?a=1&amp;b=2"/);
});
