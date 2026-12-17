// Los temas de la consola, verificados sobre el CSS real (sin navegador).
// Un tema nuevo (o un retoque de colores) no puede dejar texto ilegible ni una
// variable sin definir: eso se nota en pantalla recien cuando alguien lo usa.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { THEMES } from '../public/appearance.js';
import { TOKEN_NAMES, contrastChecks, parseColor, parseThemeBlocks, readStyles, resolveTheme } from './themeCss.js';

const blocks = parseThemeBlocks();
const ids = THEMES.map((theme) => theme.id);

// Variables que no son color: las define :root y los temas no las repiten.
const NO_COLOR = new Set(['--sans', '--serif', '--mono', '--font', '--chat-font']);

test('cada tema de appearance.js tiene su bloque de CSS, y viceversa', () => {
  const conBloque = ['dark', ...Object.keys(blocks.themes)];
  assert.deepEqual([...conBloque].sort(), [...ids].sort());
});

test('los dos temas declaran su esquema', () => {
  assert.deepEqual(ids, ['light', 'dark']);
  for (const theme of THEMES) {
    assert.equal(theme.scheme, theme.id, `el tema ${theme.id} declara otro esquema`);
  }
});

test('el esquema declarado de cada tema coincide con su color-scheme', () => {
  const css = readStyles();
  for (const theme of THEMES) {
    const open = theme.id === 'dark' ? ':root {' : `html[data-theme='${theme.id}'] {`;
    const start = css.indexOf(open);
    const body = css.slice(start, css.indexOf('\n}\n', start));
    assert.match(body, new RegExp(`color-scheme: ${theme.scheme};`), `${theme.id} deberia ser ${theme.scheme}`);
  }
});

test('todos los temas definen las mismas variables de color que :root', () => {
  const requeridas = Object.keys(blocks.root).filter((name) => !NO_COLOR.has(name));
  assert.ok(requeridas.length > 25, 'no se leyeron las variables de :root');
  for (const [id, vars] of Object.entries(blocks.themes)) {
    const faltan = requeridas.filter((name) => !(name in vars));
    assert.deepEqual(faltan, [], `el tema "${id}" no define: ${faltan.join(', ')}`);
  }
});

test('cada color de cada tema se puede leer', () => {
  for (const id of ids) {
    const vars = resolveTheme(id, blocks);
    for (const [name, value] of Object.entries(vars)) {
      if (NO_COLOR.has(name)) continue;
      assert.ok(parseColor(value), `${id}: ${name} = "${value}" no es un color valido`);
    }
  }
});

test('la sintaxis se tematiza con variables, no con reglas copiadas por tema', () => {
  const css = readStyles();
  assert.ok(!/data-theme='[a-z-]+'\] \.tok-/.test(css), 'quedaron reglas .tok-* por tema');
  for (const name of TOKEN_NAMES) {
    assert.match(css, new RegExp(`\\.tok-${name} \\{ color: var\\(--tok-${name}\\);`), `.tok-${name} no usa su variable`);
    for (const id of ids) assert.ok(resolveTheme(id, blocks)[`--tok-${name}`], `${id} sin --tok-${name}`);
  }
});

for (const id of ids) {
  test(`contraste del tema "${id}" cumple los pisos (texto AA/AAA, sintaxis 3:1)`, () => {
    const fallas = contrastChecks(resolveTheme(id, blocks))
      .filter((check) => check.ratio < check.min)
      .map((check) => `${check.name} ${check.ratio.toFixed(2)} < ${check.min}`);
    assert.deepEqual(fallas, [], `${id}: ${fallas.join(' | ')}`);
  });
}

test('metaColor y los tres colores editables coinciden con el CSS de cada tema', () => {
  for (const theme of THEMES) {
    const vars = resolveTheme(theme.id, blocks);
    assert.equal(theme.metaColor.toLowerCase(), vars['--bg'].toLowerCase(), `${theme.id}: metaColor != --bg`);
    for (const key of ['bg', 'text', 'accent']) {
      assert.equal(
        theme.colors[key].toLowerCase(),
        vars[`--${key}`].toLowerCase(),
        `${theme.id}: ${key} editable no coincide con --${key}`
      );
    }
  }
});
