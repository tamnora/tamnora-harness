import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, highlight } from '../public/markdown.js';

test('escapes raw HTML from model output', () => {
  const html = renderMarkdown('<script>alert(1)</script>');
  assert.ok(!html.includes('<script>'));
  assert.match(html, /&lt;script&gt;/);
});

test('renders headings, bold, inline code and lists', () => {
  const html = renderMarkdown('# Título\n\n**negrita** y `code`');
  assert.match(html, /<h1>Título<\/h1>/);
  assert.match(html, /<strong>negrita<\/strong>/);
  assert.match(html, /<code>code<\/code>/);

  const list = renderMarkdown('- uno\n- dos');
  assert.equal(list, '<ul><li>uno</li><li>dos</li></ul>');
});

test('renders fenced code blocks and highlights keywords/strings', () => {
  const html = renderMarkdown('```js\nconst x = "hola"; // nota\n```');
  assert.match(html, /class="code-block"/);
  assert.match(html, /tok-keyword">const</);
  assert.match(html, /tok-string">&quot;hola&quot;</);
  assert.match(html, /tok-comment">\/\/ nota</);
});

test('only allows http(s) links', () => {
  assert.match(renderMarkdown('[x](https://a.com)'), /<a href="https:\/\/a\.com"/);
  assert.ok(!renderMarkdown('[x](javascript:alert(1))').includes('<a '));
});

test('renders pipe tables with alignment and stops at the next block', () => {
  const md = [
    '| Archivo | Qué es | Centro | Derecha |',
    '| --- | :-- | :-: | --: |',
    '| index.html | Landing | x | y |',
    '| `a.js` | **script** | z | w |',
    '',
    'sigue el texto',
  ].join('\n');
  const html = renderMarkdown(md);
  assert.match(html, /<div class="table-wrap"><table>/);
  assert.match(html, /<th>Archivo<\/th>/);
  assert.match(html, /<th style="text-align:center">Centro<\/th>/);
  assert.match(html, /<th style="text-align:right">Derecha<\/th>/);
  assert.match(html, /<td style="text-align:left">Landing<\/td>/);
  assert.match(html, /<td><code>a\.js<\/code><\/td>/);
  assert.match(html, /<td style="text-align:left"><strong>script<\/strong><\/td>/);
  assert.match(html, /<\/tbody><\/table><\/div>\n<p>sigue el texto<\/p>/);
});

test('table cells are escaped and escaped pipes stay in one cell', () => {
  const html = renderMarkdown('| col | col2 |\n| --- | --- |\n| a \\| b | <script> |');
  assert.match(html, /<td>a \| b<\/td>/);
  assert.ok(!html.includes('<script>'));
  assert.match(html, /&lt;script&gt;/);
});

test('a lone pipe line without a delimiter row stays a paragraph', () => {
  const html = renderMarkdown('foo | bar');
  assert.ok(!html.includes('<table'));
  assert.equal(html, '<p>foo | bar</p>');
});

test('highlight escapes code content', () => {
  assert.equal(highlight('a < b', 'bash'), 'a &lt; b');
});
