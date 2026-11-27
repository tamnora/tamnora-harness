import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderSummaryChart, smoothPath, niceScale } from '../public/summaryChart.js';

test('niceScale usa pasos redondos y cubre el maximo', () => {
  for (const max of [1, 7, 12, 25, 40, 137, 640, 1500]) {
    const { ticks, top } = niceScale(max);
    assert.equal(ticks.length, 5);
    assert.ok(top >= max, `el techo ${top} no cubre ${max}`);
    const step = ticks[1] - ticks[0];
    assert.ok(step > 0);
    for (let i = 0; i < ticks.length; i += 1) assert.equal(ticks[i], step * i);
  }
});

test('niceScale no divide por cero con una serie vacia o en cero', () => {
  const zero = niceScale(0);
  assert.ok(zero.top > 0);
  assert.equal(zero.ticks[0], 0);
});

test('smoothPath arma una curva con cubicas y sin NaN', () => {
  const path = smoothPath([
    { x: 0, y: 10 },
    { x: 10, y: 4 },
    { x: 20, y: 8 },
  ]);
  assert.match(path, /^M 0 10 C /);
  assert.ok(path.includes(' C '));
  assert.ok(!path.includes('NaN'));
});

test('smoothPath tolera un solo punto', () => {
  assert.equal(smoothPath([{ x: 5, y: 6 }]), 'M 5 6');
  assert.equal(smoothPath([]), '');
});

test('renderSummaryChart dibuja area con degradado, curva y leyenda', () => {
  const svg = renderSummaryChart({
    labels: ['13/11', '14/11', '15/11'],
    values: [6, 0, 17],
    legend: 'turnos por día',
  });
  assert.match(svg, /^<svg /);
  assert.ok(svg.includes('linearGradient'));
  assert.ok(svg.includes('fill="url(#resumen-area)"'));
  assert.ok(svg.includes('class="sc-area"'));
  assert.ok(svg.includes('class="sc-line"'));
  assert.ok(svg.includes('class="sc-dot"'));
  assert.ok(svg.includes('TURNOS POR DÍA'));
  assert.equal((svg.match(/class="sc-hit"/g) || []).length, 3);
});

test('renderSummaryChart expone el valor de cada dia para el tooltip', () => {
  const svg = renderSummaryChart({ labels: ['a', 'b'], values: [4, 9] });
  assert.ok(svg.includes('data-v="4"'));
  assert.ok(svg.includes('data-v="9"'));
  assert.ok(svg.includes('data-label="b"'));
});

test('renderSummaryChart escapa los labels y no rompe el svg', () => {
  const svg = renderSummaryChart({ labels: ['<b>x</b>', 'a&b'], values: [1, 2] });
  assert.ok(!svg.includes('<b>x</b>'));
  assert.ok(svg.includes('&lt;b&gt;x&lt;/b&gt;'));
  assert.ok(svg.includes('a&amp;b'));
});

test('renderSummaryChart aplica el formato a los ticks y al tooltip', () => {
  const svg = renderSummaryChart({
    labels: ['a', 'b'],
    values: [159794405, 200674986],
    legend: 'tokens',
    format: (value) => `${Math.round(value / 1e6)} M`,
  });
  assert.ok(svg.includes('>0 M</text>'));
  assert.ok(svg.includes('data-t="160 M"'));
  assert.ok(!svg.includes('>159794405<'));
});

test('renderSummaryChart sin format escribe el numero crudo', () => {
  const svg = renderSummaryChart({ labels: ['a'], values: [7] });
  assert.ok(svg.includes('data-t="7"'));
  // La escala de 7 sube a 8 con paso 2: los ticks salen crudos, sin abreviar.
  assert.ok(svg.includes('>8</text>'));
  assert.ok(svg.includes('>2</text>'));
  assert.ok(!svg.includes('M</text>'));
});

test('renderSummaryChart devuelve vacio sin datos o con largos distintos', () => {
  assert.equal(renderSummaryChart({ labels: [], values: [] }), '');
  assert.equal(renderSummaryChart({ labels: ['a'], values: [1, 2] }), '');
  assert.equal(renderSummaryChart({}), '');
});

test('renderSummaryChart con valores negativos o basura los lleva a cero', () => {
  const svg = renderSummaryChart({ labels: ['a', 'b'], values: [-5, 'x'] });
  assert.ok(svg.includes('data-v="0"'));
  assert.ok(!svg.includes('NaN'));
});
