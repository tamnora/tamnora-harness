/**
 * Grafico de la vista Resumen: una serie de lineas con curva suave, area con
 * degradado, ejes "lindos" y una capa de puntos para el tooltip.
 *
 * Va aparte de `chart.js` (el de la tool `show_chart`) a proposito: ese dibuja
 * barras/lineas/torta para las tarjetas del chat y no tiene curva ni relleno;
 * tocar su salida cambiaria el grafico del chat sin necesidad.
 */

const W = 760;
const H = 264;
const PAD = { top: 18, right: 18, bottom: 30, left: 54 };
const GRADIENT_ID = 'resumen-area';

export const CHART_WIDTH = W;
export const CHART_HEIGHT = H;

function esc(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Escala con pasos redondos (1/2/5 x 10^k): devuelve los ticks y el techo, asi
 * el eje no queda en 397/794/1191.
 */
export function niceScale(maxValue, steps = 4) {
  const max = Math.max(0, Number(maxValue) || 0);
  if (max <= 0) return { step: 1, top: steps, ticks: Array.from({ length: steps + 1 }, (_, i) => i) };
  const raw = max / steps;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / pow;
  const mult = unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10;
  const step = Math.max(1, mult * pow);
  const top = step * steps;
  return { step, top, ticks: Array.from({ length: steps + 1 }, (_, i) => i * step) };
}

/** Curva suave: Catmull-Rom convertida a cubicas de Bezier. */
export function smoothPath(points) {
  if (!points.length) return '';
  const round = (value) => Math.round(value * 10) / 10;
  let path = `M ${round(points[0].x)} ${round(points[0].y)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i - 1] || points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] || p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    path += ` C ${round(c1x)} ${round(c1y)}, ${round(c2x)} ${round(c2y)}, ${round(p2.x)} ${round(p2.y)}`;
  }
  return path;
}

/** Labels del eje X espaciados para que no se pisen. */
function xTickIndexes(count, max = 6) {
  if (count <= max) return Array.from({ length: count }, (_, i) => i);
  const stride = Math.ceil(count / max);
  const out = [];
  for (let i = 0; i < count; i += stride) out.push(i);
  if (out.at(-1) !== count - 1) out.push(count - 1);
  return out;
}

/**
 * SVG del grafico. Devuelve '' si no hay datos.
 *
 * `format(value)` decide como se escribe un valor en el eje y en el tooltip
 * (asi los millones no rompen la escala). Cada dia lleva un `<rect>`
 * transparente con `data-i`/`data-v`/`data-t`/`data-label` para que la vista
 * muestre el tooltip sin recalcular la geometria.
 */
export function renderSummaryChart({ labels = [], values = [], legend = 'turnos', format } = {}) {
  const points = Array.isArray(values) ? values.map((value) => Math.max(0, Number(value) || 0)) : [];
  const names = Array.isArray(labels) ? labels : [];
  if (!points.length || points.length !== names.length) return '';
  const write = typeof format === 'function' ? format : (value) => String(value);

  const { top, ticks } = niceScale(Math.max(...points));
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const groupW = plotW / points.length;
  const yAt = (value) => PAD.top + (1 - value / top) * plotH;
  const xAt = (i) => PAD.left + groupW * (i + 0.5);
  const base = PAD.top + plotH;

  const coords = points.map((value, i) => ({ x: xAt(i), y: yAt(value) }));
  const line = smoothPath(coords);
  const area = `${line} L ${coords.at(-1).x.toFixed(1)} ${base} L ${coords[0].x.toFixed(1)} ${base} Z`;

  const grid = ticks
    .map((tick) => {
      const y = yAt(tick).toFixed(1);
      return (
        `<line class="sc-grid" x1="${PAD.left}" y1="${y}" x2="${W - PAD.right}" y2="${y}" />` +
        `<text class="sc-tick" x="${PAD.left - 10}" y="${Number(y) + 4}" text-anchor="end">${esc(
          write(tick)
        )}</text>`
      );
    })
    .join('');

  const xLabels = xTickIndexes(names.length)
    .map(
      (i) =>
        `<text class="sc-tick" x="${xAt(i).toFixed(1)}" y="${base + 20}" text-anchor="middle">${esc(names[i])}</text>`
    )
    .join('');

  const dots = coords
    .map((point) => `<circle class="sc-dot" cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="3.5" />`)
    .join('');

  const hits = coords
    .map(
      (point, i) =>
        `<rect class="sc-hit" x="${(PAD.left + groupW * i).toFixed(1)}" y="${PAD.top}" width="${groupW.toFixed(
          1
        )}" height="${plotH}" data-i="${i}" data-v="${points[i]}" data-t="${esc(
          write(points[i])
        )}" data-label="${esc(names[i])}" />`
    )
    .join('');

  const legendMark =
    `<line class="sc-legend-mark" x1="${PAD.left}" y1="${H - 4}" x2="${PAD.left + 18}" y2="${H - 4}" />` +
    `<text class="sc-legend" x="${PAD.left + 26}" y="${H - 1}">${esc(String(legend).toUpperCase())}</text>`;

  return (
    `<svg class="sc-chart" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" ` +
    `role="img" aria-label="${esc(legend)}">` +
    `<defs><linearGradient id="${GRADIENT_ID}" x1="0" y1="0" x2="0" y2="1">` +
    `<stop class="sc-grad-top" offset="0%" /><stop class="sc-grad-bottom" offset="100%" />` +
    `</linearGradient></defs>` +
    `${grid}<path class="sc-area" d="${area}" fill="url(#${GRADIENT_ID})" />` +
    `<path class="sc-line" d="${line}" fill="none" />${dots}${xLabels}${legendMark}${hits}</svg>`
  );
}
