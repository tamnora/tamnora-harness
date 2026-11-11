// Graficos SVG de la tool `show_chart`: estructura, datos y escape de markup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeChart, renderChart } from '../public/chart.js';

const SALES = {
  title: 'Ventas',
  type: 'bar',
  unit: 'USD',
  labels: ['Ene', 'Feb', 'Mar'],
  series: [
    { name: '2024', values: [10, 22, 18] },
    { name: '2025', values: [14, 20, 30] },
  ],
};

test('normalizeChart alinea labels y series y descarta lo invalido', () => {
  const spec = normalizeChart(SALES);
  assert.equal(spec.labels.length, 3);
  assert.equal(spec.series.length, 2);
  assert.deepEqual(spec.series[0].values, [10, 22, 18]);

  const padded = normalizeChart({ labels: ['a', 'b'], series: [{ values: [1] }] });
  assert.deepEqual(padded.series[0].values, [1, 0]);

  assert.equal(normalizeChart({ labels: [], series: [{ values: [1] }] }), null);
  assert.equal(normalizeChart({ labels: ['a'], series: [] }), null);
  assert.equal(normalizeChart({ type: 'pie', labels: ['a'], series: [{ values: [-1] }] }), null);
  assert.equal(normalizeChart({ labels: ['a'], series: [{ values: ['x'] }] }).series[0].values[0], 0);
});

test('renderChart dibuja barras, lineas y torta como SVG', () => {
  const bar = renderChart(SALES);
  assert.match(bar, /^<svg class="chart"/);
  assert.match(bar, /<rect /); // barras
  assert.match(bar, /<line /); // ejes
  assert.match(bar, /viewBox="0 0 720 420"/);
  assert.match(bar, /aria-label="Ventas"/);

  const line = renderChart({ ...SALES, type: 'line' });
  assert.match(line, /<polyline /);
  assert.match(line, /<circle /);

  const pie = renderChart({ type: 'pie', labels: ['a', 'b'], series: [{ values: [1, 3] }] });
  assert.match(pie, /<path /);
  assert.match(pie, /\(25%\)/);
  assert.match(pie, /\(75%\)/);
});

test('renderChart escapa todo lo que viene del modelo', () => {
  const svg = renderChart({
    title: '<script>alert(1)</script>',
    labels: ['"><img src=x onerror=alert(1)>', 'b'],
    series: [{ name: '<b>x</b>', values: [1, 2] }],
  });
  assert.ok(!svg.includes('<script'), svg);
  assert.ok(!svg.includes('<img'), svg);
  assert.ok(!svg.includes('<b>'), svg);
  assert.match(svg, /&lt;script&gt;/);

  assert.equal(renderChart({ labels: [], series: [] }), '');
  assert.equal(renderChart(null), '');
});

test('renderChart no se rompe con extremos numericos', () => {
  const svg = renderChart({ labels: ['a', 'b', 'c'], series: [{ values: [-5, 0, 12.5] }] });
  assert.match(svg, /<rect /);
  const pie = renderChart({ type: 'pie', labels: ['único'], series: [{ values: [1] }] });
  assert.match(pie, /<circle /); // 100% es un circulo, no un arco degenerado
});
