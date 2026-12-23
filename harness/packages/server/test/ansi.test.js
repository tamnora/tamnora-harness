// Los colores ANSI de la salida de un proceso (el modal de logs de `procs`),
// verificados sobre el parser puro: `npm run build` en Windows los escribe en
// el stdout aunque lo lean por un pipe, y sin esto se veian como `[36m`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ansiRuns, ansiText, hasAnsi } from '../public/ansi.js';
import { contrast, parseColor, parseThemeBlocks, resolveTheme } from './themeCss.js';

// La primera linea real de `vite build` (5.2.8) tal como la escribe en Windows.
const VITE = '\x1b[36mvite v5.2.8 \x1b[32mbuilding for production...\x1b[36m\x1b[39m\n';

test('ansiText saca las secuencias y deja el texto que se ve', () => {
  assert.equal(ansiText(VITE), 'vite v5.2.8 building for production...\n');
  assert.equal(ansiText('\x1b[2mdist/\x1b[22mindex.html\x1b[1m\x1b[2m 0.52 kB\x1b[22m'), 'dist/index.html 0.52 kB');
  assert.equal(ansiText('sin colores'), 'sin colores');
  assert.equal(ansiText(null), '');
});

test('ansiText tambien descarta las CSI que no son color y las OSC', () => {
  // borrar linea (K), mover el cursor (A), y el titulo de terminal (OSC)
  assert.equal(ansiText('a\x1b[2Kb\x1b[3Ac'), 'abc');
  assert.equal(ansiText('\x1b]0;titulo\x07listo'), 'listo');
  // un ESC suelto no queda como caracter de control visible
  assert.equal(ansiText('fin\x1b'), 'fin');
});

test('hasAnsi distingue la salida con colores de la que no', () => {
  assert.equal(hasAnsi(VITE), true);
  assert.equal(hasAnsi('npm run build'), false);
});

test('ansiRuns parte la linea de Vite en tramos con su color', () => {
  const runs = ansiRuns(VITE);
  assert.deepEqual(runs, [
    { text: 'vite v5.2.8 ', classes: ['ansi-fg-cyan'] },
    { text: 'building for production...', classes: ['ansi-fg-green'] },
    { text: '\n', classes: [] },
  ]);
});

test('los tramos sin estilo van sueltos y se juntan si el estado no cambia', () => {
  assert.deepEqual(ansiRuns('texto plano'), [{ text: 'texto plano', classes: [] }]);

  const runs = ansiRuns('a\x1b[1mb\x1b[22mc');
  assert.deepEqual(runs, [
    { text: 'a', classes: [] },
    { text: 'b', classes: ['ansi-bold'] },
    { text: 'c', classes: [] },
  ]);

  // dos SGR equivalentes seguidos no abren dos spans
  const seguidos = ansiRuns('\x1b[32m\x1b[32mverde');
  assert.deepEqual(seguidos, [{ text: 'verde', classes: ['ansi-fg-green'] }]);
});

test('atiende negrita, atenuado, cursiva, subrayado y tachado, y los apaga', () => {
  const runs = ansiRuns('\x1b[1;2;3;4;9mtodo\x1b[22;23;24;29mnada');
  assert.deepEqual(runs[0].classes, ['ansi-bold', 'ansi-dim', 'ansi-italic', 'ansi-underline', 'ansi-strike']);
  assert.deepEqual(runs[1].classes, []);
});

test('los 16 colores, el fondo y el reset', () => {
  assert.deepEqual(ansiRuns('\x1b[31mrojo')[0].classes, ['ansi-fg-red']);
  assert.deepEqual(ansiRuns('\x1b[92mverde claro')[0].classes, ['ansi-fg-bright-green']);
  assert.deepEqual(ansiRuns('\x1b[44;97mfondo')[0].classes, ['ansi-fg-bright-white', 'ansi-bg-blue']);
  assert.deepEqual(ansiRuns('\x1b[41;1malerta\x1b[0mlimpio'), [
    { text: 'alerta', classes: ['ansi-bold', 'ansi-bg-red'] },
    { text: 'limpio', classes: [] },
  ]);
  // 39/49 vuelven al color por defecto sin tocar los atributos
  assert.deepEqual(ansiRuns('\x1b[1;31;41mx\x1b[39;49my'), [
    { text: 'x', classes: ['ansi-bold', 'ansi-fg-red', 'ansi-bg-red'] },
    { text: 'y', classes: ['ansi-bold'] },
  ]);
});

test('color de 256 y truecolor salen en RGB, no como clase', () => {
  assert.deepEqual(ansiRuns('\x1b[38;5;196mrojo')[0], { text: 'rojo', classes: [], fg: 'rgb(255, 0, 0)' });
  assert.deepEqual(ansiRuns('\x1b[48;5;232mnegro')[0], { text: 'negro', classes: [], bg: 'rgb(8, 8, 8)' });
  // los indices 0-15 son la paleta del tema, no un RGB fijo
  assert.deepEqual(ansiRuns('\x1b[38;5;4mazul')[0].classes, ['ansi-fg-blue']);
  assert.deepEqual(ansiRuns('\x1b[38;2;18;52;86mazul')[0], { text: 'azul', classes: [], fg: 'rgb(18, 52, 86)' });
  // un RGB fuera de rango se recorta en vez de romper el estilo
  assert.equal(ansiRuns('\x1b[38;2;300;10;20mx')[0].fg, 'rgb(255, 10, 20)');
});

test('un SGR raro o cortado no rompe la linea', () => {
  // 38 sin los parametros completos: se ignora y el texto sigue, sin estilo
  assert.deepEqual(ansiRuns('a\x1b[38;5mb'), [{ text: 'ab', classes: [] }]);
  // parametros que no conocemos (parpadeo, invertido) no pintan nada raro
  assert.deepEqual(ansiRuns('\x1b[5;7;53mx')[0].classes, []);
  // el texto con pinta de HTML queda como texto: los tramos no son HTML
  const html = ansiRuns('<img src=x onerror=alert(1)>');
  assert.equal(html.length, 1);
  assert.equal(html[0].text, '<img src=x onerror=alert(1)>');
});

test('la paleta ANSI se lee sobre el fondo de los logs en los dos temas', () => {
  const blocks = parseThemeBlocks();
  for (const id of ['dark', 'light']) {
    const vars = resolveTheme(id, blocks);
    const fondo = parseColor(vars['--theirs']);
    const nombres = Object.keys(vars).filter((name) => name.startsWith('--ansi-'));
    assert.equal(nombres.length, 16, `${id}: faltan colores ANSI (${nombres.length})`);
    for (const nombre of nombres) {
      const color = parseColor(vars[nombre]);
      assert.ok(color, `${id}: ${nombre} no es un color`);
      const ratio = contrast(color, fondo);
      assert.ok(ratio >= 3, `${id}: ${nombre} sobre el fondo de los logs da ${ratio.toFixed(2)} < 3`);
    }
  }
});
