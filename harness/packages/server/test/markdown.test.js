import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, highlight, speechText } from '../public/markdown.js';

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

test('renders markdown images inline from safe sources', () => {
  const html = renderMarkdown('![un gato](https://a.com/gato.png)');
  assert.match(
    html,
    /<img class="md-img" src="https:\/\/a\.com\/gato\.png" alt="un gato" loading="lazy" referrerpolicy="no-referrer">/
  );

  // `capturas/<nombre>` es alias de la casa: se reescribe al endpoint que sirve el archivo.
  assert.match(renderMarkdown('![x](capturas/abc-123.png)'), /src="\/api\/screenshots\/abc-123\.png"/);
  assert.match(renderMarkdown('![x](/api/screenshots/a.png)'), /src="\/api\/screenshots\/a\.png"/);
  assert.match(
    renderMarkdown('![x](data:image/png;base64,iVBORw0KGgo=)'),
    /src="data:image\/png;base64,iVBORw0KGgo="/
  );

  // El alt con codigo inline se restaura a texto plano (sin markup en el atributo).
  const alt = renderMarkdown('![a `c` b](https://a.com/i.png)');
  assert.match(alt, /alt="a c b"/);

  // Fuente insegura: queda el texto literal, sin <img>.
  assert.ok(!renderMarkdown('![x](javascript:alert(1))').includes('<img'));
  assert.ok(!renderMarkdown('![x](data:text/html,x))').includes('<img'));
});

test('workspace images resolve through /api/files/raw when hay rawBase', () => {
  const opts = { rawBase: '/api/files/raw?root=X&path=' };
  assert.match(
    renderMarkdown('![captura](captura-desktop.png)', opts),
    /src="\/api\/files\/raw\?root=X&amp;path=captura-desktop\.png"/
  );
  assert.match(
    renderMarkdown('![x](shots/movil.png)', opts),
    /src="\/api\/files\/raw\?root=X&amp;path=shots%2Fmovil\.png"/
  );
  // Con imagePrefix (preview de un .md) la ruta se resuelve contra su carpeta.
  assert.match(
    renderMarkdown('![x](img/a.png)', { ...opts, imagePrefix: 'docs' }),
    /path=docs%2Fimg%2Fa\.png/
  );
  // Sin rawBase no hay endpoint posible: queda el texto literal.
  assert.ok(!renderMarkdown('![x](captura-desktop.png)').includes('<img'));
  // Rutas que se escapan del workspace jamas renderizan.
  assert.ok(!renderMarkdown('![x](../fuera.png)', opts).includes('<img'));
});

test('un span de codigo que es un archivo de imagen se muestra inline', () => {
  const opts = { rawBase: '/api/files/raw?root=X&path=' };
  const html = renderMarkdown('Quedan en `captura-desktop.png` y `notas.txt`.', opts);
  assert.match(
    html,
    /<img class="md-img md-img-auto" src="\/api\/files\/raw\?root=X&amp;path=captura-desktop\.png" alt="captura-desktop\.png" loading="lazy" referrerpolicy="no-referrer">/
  );
  assert.match(html, /<code>notas\.txt<\/code>/);
  // Sin rawBase el span queda como codigo (fallback textual).
  assert.match(renderMarkdown('Quedan en `captura-desktop.png`.'), /<code>captura-desktop\.png<\/code>/);
  // `capturas/<nombre>` es imagen de la casa y se auto-muestra tambien.
  assert.match(renderMarkdown('Ahí está `capturas/abc-123.png`.'), /src="\/api\/screenshots\/abc-123\.png"/);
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

test('highlight resalta html: tags, atributos, strings y comentarios', () => {
  const html = highlight('<a href="/x">hola</a><!-- nota -->', 'html');
  assert.match(html, /tok-tag">a</);
  assert.match(html, /tok-attr">href</);
  assert.match(html, /tok-string">&quot;\/x&quot;</);
  assert.match(html, /tok-comment">&lt;!-- nota --&gt;</);
  assert.ok(!html.includes('<a '));
});

test('highlight resalta css: selectores, propiedades, colores y medidas', () => {
  const css = highlight('.btn { color: #fff; width: 10px; }', 'css');
  assert.match(css, /tok-selector">\.btn</);
  assert.match(css, /tok-attr">color</);
  assert.match(css, /tok-number">#fff</);
  assert.match(css, /tok-number">10px</);
});

test('speechText saca bloques de codigo y tablas', () => {
  const md = [
    'Te dejo el resumen.',
    '',
    '```js',
    'const x = 1;',
    '```',
    '',
    'Y una tabla:',
    '',
    '| a | b |',
    '| - | - |',
    '| 1 | 2 |',
    '',
    'Fin.',
  ].join('\n');
  const spoken = speechText(md);
  assert.doesNotMatch(spoken, /const x/);
  assert.doesNotMatch(spoken, /1 \| 2/);
  assert.match(spoken, /Te dejo el resumen\./);
  assert.match(spoken, /Fin\./);
});

test('speechText limpia marcas de markdown y aplasta espacios', () => {
  const spoken = speechText('# Título\n\n**Nombre:** Daniel\n\n- uno\n- dos');
  assert.equal(spoken, 'Título Nombre: Daniel uno dos');
});

test('speechText mantiene el texto de inline code', () => {
  assert.equal(speechText('Corré `npm test` y listo.'), 'Corré npm test y listo.');
});

test('speechText recorta en un limite con maxChars', () => {
  const spoken = speechText(`${'hola '.repeat(40)}`, { maxChars: 50 });
  assert.ok(spoken.length <= 51);
  assert.match(spoken, /…$/);
});

test('speechText devuelve vacio si solo hay codigo', () => {
  assert.equal(speechText('```\nsolo codigo\n```'), '');
});
