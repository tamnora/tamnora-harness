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

test('highlight escapes code content', () => {
  assert.equal(highlight('a < b', 'bash'), 'a &lt; b');
});
