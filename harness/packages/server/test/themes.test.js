// Los temas de la consola, verificados sobre el CSS real (sin navegador).
// Un preset nuevo (o un retoque de colores) no puede dejar texto ilegible ni una
// variable sin definir: eso se nota en pantalla recien cuando alguien lo usa.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, THEMES } from '../public/appearance.js';
import { TOKEN_NAMES, contrastChecks, parseColor, parseThemeBlocks, readStyles, resolveTheme } from './themeCss.js';

const blocks = parseThemeBlocks();
const ids = PRESETS.map((preset) => preset.id);

// Variables que no son color: las define :root y los temas no las repiten.
const NO_COLOR = new Set(['--sans', '--serif', '--mono', '--font', '--chat-font']);

test('cada preset de appearance.js tiene su bloque de CSS, y viceversa', () => {
  const conBloque = ['dark', ...Object.keys(blocks.themes)];
  assert.deepEqual([...conBloque].sort(), [...ids].sort());
});

test('los dos temas usan un preset de su mismo esquema', () => {
  assert.equal(THEMES.length, 2);
  for (const theme of THEMES) {
    const preset = PRESETS.find((item) => item.id === theme.preset);
    assert.ok(preset, `el tema ${theme.id} no tiene preset por defecto`);
    assert.equal(preset.scheme, theme.scheme, `el preset de ${theme.id} es de otro esquema`);
  }
});

test('el esquema declarado de cada preset coincide con su color-scheme', () => {
  const css = readStyles();
  for (const preset of PRESETS) {
    const open = preset.id === 'dark' ? ':root {' : `html[data-theme='${preset.id}'] {`;
    const start = css.indexOf(open);
    const body = css.slice(start, css.indexOf('\n}\n', start));
    assert.match(body, new RegExp(`color-scheme: ${preset.scheme};`), `${preset.id} deberia ser ${preset.scheme}`);
  }
});

test('todos los presets definen las mismas variables de color que :root', () => {
  const requeridas = Object.keys(blocks.root).filter((name) => !NO_COLOR.has(name));
  assert.ok(requeridas.length > 25, 'no se leyeron las variables de :root');
  for (const [id, vars] of Object.entries(blocks.themes)) {
    const faltan = requeridas.filter((name) => !(name in vars));
    assert.deepEqual(faltan, [], `el preset "${id}" no define: ${faltan.join(', ')}`);
  }
});

test('cada color de cada preset se puede leer', () => {
  for (const id of ids) {
    const vars = resolveTheme(id, blocks);
    for (const [name, value] of Object.entries(vars)) {
      if (NO_COLOR.has(name)) continue;
      assert.ok(parseColor(value), `${id}: ${name} = "${value}" no es un color valido`);
    }
  }
});

test('la sintaxis se tematiza con variables, no con reglas copiadas por preset', () => {
  const css = readStyles();
  assert.ok(!/data-theme='[a-z-]+'\] \.tok-/.test(css), 'quedaron reglas .tok-* por preset');
  for (const name of TOKEN_NAMES) {
    assert.match(css, new RegExp(`\\.tok-${name} \\{ color: var\\(--tok-${name}\\);`), `.tok-${name} no usa su variable`);
    for (const id of ids) assert.ok(resolveTheme(id, blocks)[`--tok-${name}`], `${id} sin --tok-${name}`);
  }
});

for (const id of ids) {
  test(`contraste del preset "${id}" cumple los pisos (texto AA/AAA, sintaxis 3:1)`, () => {
    const fallas = contrastChecks(resolveTheme(id, blocks))
      .filter((check) => check.ratio < check.min)
      .map((check) => `${check.name} ${check.ratio.toFixed(2)} < ${check.min}`);
    assert.deepEqual(fallas, [], `${id}: ${fallas.join(' | ')}`);
  });
}

test('metaColor y los tres colores editables coinciden con el CSS de cada preset', () => {
  for (const preset of PRESETS) {
    const vars = resolveTheme(preset.id, blocks);
    assert.equal(preset.metaColor.toLowerCase(), vars['--bg'].toLowerCase(), `${preset.id}: metaColor != --bg`);
    for (const key of ['bg', 'text', 'accent']) {
      assert.equal(
        preset.colors[key].toLowerCase(),
        vars[`--${key}`].toLowerCase(),
        `${preset.id}: ${key} editable no coincide con --${key}`
      );
    }
  }
});
