// Graficos SVG (barras, lineas, torta) para la tool `show_chart`. Sin
// dependencias y con todo el texto escapado: los datos vienen del modelo y no
// pueden inyectar markup. Es puro (sin DOM) para poder testearlo en Node.

const PALETTE = [
  '#4e79a7',
  '#f28e2b',
  '#e15759',
  '#76b7b2',
  '#59a14f',
  '#edc948',
  '#b07aa1',
  '#ff9da7',
];

const W = 720;
const H = 420;
const PAD = { top: 16, right: 16, bottom: 34, left: 64 };
const MAX_LABELS = 24;
const MAX_SERIES = 6;

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmt(value) {
  const v = Number(value) || 0;
  return String(Math.round(v * 100) / 100);
}

function shorten(value, max) {
  const raw = String(value ?? '');
  return raw.length > max ? `${raw.slice(0, max - 1)}…` : raw;
}

/** Redondeo "lindo" hacia arriba: 1/2/5 × 10^k. */
function niceCeil(value) {
  const v = Number(value);
  if (!Number.isFinite(v) || v <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  const unit = v / pow;
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * pow;
}

/**
 * Normaliza la spec de un grafico (labels y series alineados y numericos).
 * Devuelve null si no queda nada para dibujar.
 */
export function normalizeChart(spec) {
  const s = spec && typeof spec === 'object' ? spec : {};
  const labels = (Array.isArray(s.labels) ? s.labels : [])
    .slice(0, MAX_LABELS)
    .map((l, idx) => String(l ?? '').trim() || `#${idx + 1}`);
  if (!labels.length) return null;
  const n = labels.length;
  const series = (Array.isArray(s.series) ? s.series : [])
    .filter((item) => item && typeof item === 'object' && Array.isArray(item.values))
    .slice(0, MAX_SERIES)
    .map((item, idx) => ({
      name: shorten(String(item.name ?? '').trim() || `Serie ${idx + 1}`, 24),
      values: Array.from({ length: n }, (_, i) => {
        const v = Number(item.values[i]);
        return Number.isFinite(v) ? v : 0;
      }),
    }));
  if (!series.length) return null;
  const type = ['bar', 'line', 'pie'].includes(s.type) ? s.type : 'bar';
  if (type === 'pie' && series[0].values.every((v) => v <= 0)) return null;
  return {
    type,
    title: shorten(String(s.title ?? '').trim(), 120),
    unit: shorten(String(s.unit ?? '').trim(), 20),
    labels,
    series,
  };
}

function gridAndAxes(series, unit, plot) {
  const { x0, y0, plotW, plotH } = plot;
  const values = series.flatMap((s) => s.values);
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  const yTop = niceCeil(max);
  const yBottom = min < 0 ? -niceCeil(-min) : 0;
  const y = (v) => y0 + (plotH * (yTop - v)) / (yTop - yBottom || 1);

  const out = [];
  for (let i = 0; i <= 4; i += 1) {
    const value = yBottom + ((yTop - yBottom) * i) / 4;
    const yy = y(value);
    out.push(
      `<line x1="${x0}" y1="${yy}" x2="${x0 + plotW}" y2="${yy}" stroke="currentColor" stroke-opacity="${
        value === 0 ? 0.45 : 0.12
      }" />`
    );
    const label = i === 4 && unit ? `${fmt(value)} ${unit}` : fmt(value);
    out.push(
      `<text class="chart-tick" x="${x0 - 8}" y="${yy + 4}" text-anchor="end">${esc(label)}</text>`
    );
  }
  return { svg: out.join(''), y };
}

function xLabels(labels, plot) {
  const { x0, y0, plotW, plotH } = plot;
  const step = Math.ceil(labels.length / 12);
  const groupW = plotW / labels.length;
  const out = [];
  labels.forEach((label, i) => {
    if (i % step !== 0) return;
    out.push(
      `<text class="chart-tick" x="${x0 + groupW * (i + 0.5)}" y="${y0 + plotH + 20}" text-anchor="middle">${esc(
        shorten(label, 12)
      )}</text>`
    );
  });
  return out.join('');
}

function legend(names, y) {
  let x = PAD.left;
  const out = [];
  names.forEach((name, i) => {
    out.push(`<rect x="${x}" y="${y - 10}" width="12" height="12" rx="2" fill="${PALETTE[i % PALETTE.length]}" />`);
    out.push(`<text class="chart-legend" x="${x + 18}" y="${y}">${esc(name)}</text>`);
    x += 30 + shorten(name, 18).length * 7;
  });
  return out.join('');
}

function barLineChart(spec) {
  const { labels, series, unit, type } = spec;
  const legendH = series.length > 1 ? 30 : 0;
  const plot = {
    x0: PAD.left,
    y0: PAD.top,
    plotW: W - PAD.left - PAD.right,
    plotH: H - PAD.top - PAD.bottom - legendH,
  };
  const { svg: axes, y } = gridAndAxes(series, unit, plot);
  const { x0, plotW } = plot;
  const n = labels.length;
  const groupW = plotW / n;
  const zero = y(0);
  const out = [axes];

  if (type === 'line') {
    series.forEach((s, j) => {
      const points = s.values.map((v, i) => `${x0 + groupW * (i + 0.5)},${y(v)}`).join(' ');
      out.push(
        `<polyline points="${points}" fill="none" stroke="${PALETTE[j % PALETTE.length]}" stroke-width="2.5" stroke-linejoin="round" />`
      );
      s.values.forEach((v, i) => {
        out.push(
          `<circle cx="${x0 + groupW * (i + 0.5)}" cy="${y(v)}" r="3.5" fill="${PALETTE[j % PALETTE.length]}" />`
        );
      });
    });
  } else {
    const barW = Math.min((groupW * 0.72) / series.length, 60);
    series.forEach((s, j) => {
      s.values.forEach((v, i) => {
        const yy = y(v);
        const top = Math.min(yy, zero);
        const height = Math.max(Math.abs(zero - yy), 1);
        out.push(
          `<rect x="${x0 + groupW * i + (groupW - barW * series.length) / 2 + barW * j}" y="${top}" width="${
            barW - 2
          }" height="${height}" rx="2" fill="${PALETTE[j % PALETTE.length]}" />`
        );
      });
    });
  }

  out.push(xLabels(labels, plot));
  if (series.length > 1) out.push(legend(series.map((s) => s.name), H - 12));
  return out.join('');
}

function pieChart(spec) {
  const { labels, series, unit } = spec;
  const values = series[0].values.map((v) => Math.max(0, v));
  const total = values.reduce((a, b) => a + b, 0);
  if (total <= 0) return '';
  const cx = 220;
  const cy = H / 2;
  const r = 150;
  const out = [];
  let angle = -Math.PI / 2;
  values.forEach((v, i) => {
    const slice = (v / total) * Math.PI * 2;
    const color = PALETTE[i % PALETTE.length];
    if (slice >= Math.PI * 2 - 1e-6) {
      out.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" />`);
    } else if (slice > 1e-6) {
      const x1 = cx + r * Math.cos(angle);
      const y1 = cy + r * Math.sin(angle);
      const x2 = cx + r * Math.cos(angle + slice);
      const y2 = cy + r * Math.sin(angle + slice);
      const large = slice > Math.PI ? 1 : 0;
      out.push(
        `<path d="M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z" fill="${color}" />`
      );
    }
    angle += slice;
  });

  const startY = cy - (labels.length * 26) / 2 + 8;
  labels.forEach((label, i) => {
    const pct = Math.round((values[i] / total) * 1000) / 10;
    const yy = startY + i * 26;
    out.push(`<rect x="420" y="${yy - 11}" width="12" height="12" rx="2" fill="${PALETTE[i % PALETTE.length]}" />`);
    out.push(
      `<text class="chart-legend" x="440" y="${yy}">${esc(shorten(label, 22))} — ${esc(fmt(values[i]))}${
        unit ? ` ${esc(unit)}` : ''
      } (${esc(pct)}%)</text>`
    );
  });
  return out.join('');
}

/** Renderiza un grafico como SVG. Devuelve '' si la spec no tiene datos. */
export function renderChart(spec) {
  const chart = normalizeChart(spec);
  if (!chart) return '';
  const body = chart.type === 'pie' ? pieChart(chart) : barLineChart(chart);
  const label = chart.title || `gráfico de ${chart.type === 'pie' ? 'torta' : chart.type === 'line' ? 'líneas' : 'barras'}`;
  return (
    `<svg class="chart" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" ` +
    `role="img" aria-label="${esc(label)}" preserveAspectRatio="xMidYMid meet">${body}</svg>`
  );
}
