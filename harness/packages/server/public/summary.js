import { $, api, clear, el } from './core.js';
import { renderSummaryChart } from './summaryChart.js';

const cardsEl = $('#summary-cards');
const chartEl = $('#summary-chart');
const chartNote = $('#summary-chart-note');
const projectsEl = $('#summary-projects');
const toolsEl = $('#summary-tools');
const sessionsEl = $('#summary-sessions');
const contextEl = $('#summary-context');
const whenEl = $('#summary-when');
const refreshBtn = $('#summary-refresh');
const tipEl = $('#summary-tip');
const modeTurnsBtn = $('#summary-mode-turns');
const modeTokensBtn = $('#summary-mode-tokens');

/** Serie del grafico: `turns` (actividad) o `tokens` (consumo). */
let chartMode = 'turns';
/** Ultimo snapshot recibido, para redibujar el grafico al cambiar de serie. */
let lastData = null;

const NUMBER = new Intl.NumberFormat('es-AR');

/** Enteros con separador local; los millones se abrevian (2132513892 -> 2,1 B). */
export function compactNumber(value) {
  const n = Number(value) || 0;
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${(n / 1e9).toLocaleString('es-AR', { maximumFractionDigits: 1 })} B`;
  if (abs >= 1e6) return `${(n / 1e6).toLocaleString('es-AR', { maximumFractionDigits: 1 })} M`;
  if (abs >= 1e3) return `${(n / 1e3).toLocaleString('es-AR', { maximumFractionDigits: 1 })} k`;
  return NUMBER.format(n);
}

/** '2026-11-26' -> '26/11' (el dia ya viene en hora local). */
export function dayLabel(date) {
  const [, month, day] = String(date ?? '').split('-');
  return day && month ? `${day}/${month}` : String(date ?? '');
}

/** Cuando fue: hora si es hoy, "ayer" si fue ayer y fecha corta despues. */
export function whenLabel(ms, now = Date.now()) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value <= 0) return '—';
  const date = new Date(value);
  const today = new Date(now);
  const sameDay = date.toDateString() === today.toDateString();
  if (sameDay) return date.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'ayer';
  return date.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

/** 'luma-frontend' desde una ruta (para las tablas compactas). */
export function baseName(cwd) {
  const clean = String(cwd ?? '').replace(/[\\/]+$/, '');
  if (!clean) return '(sin carpeta)';
  return clean.split(/[\\/]/).pop() || clean;
}

function metricCard(label, value, note, tone = '') {
  const box = el('div', 'resumen-card');
  box.append(el('span', 'resumen-card-label', label), el('b', 'resumen-card-value', value));
  if (note) box.append(el('small', `resumen-card-note${tone ? ` ${tone}` : ''}`, note));
  return box;
}

/** Delta de hoy contra ayer, con el signo y el color que le toca. */
function deltaNote(today, yesterday) {
  const diff = Number(today) - Number(yesterday);
  if (!Number.isFinite(diff) || diff === 0) return { text: 'igual que ayer', tone: '' };
  return {
    text: `${diff > 0 ? '▲' : '▼'} ${NUMBER.format(Math.abs(diff))} ${diff > 0 ? 'más' : 'menos'} que ayer`,
    tone: diff > 0 ? 'up' : 'down',
  };
}

function barRow(name, value, max, note) {
  const row = el('div', 'resumen-bar-row');
  const head = el('div', 'resumen-bar-head');
  head.append(el('span', 'resumen-bar-name', name), el('span', 'resumen-bar-value', note));
  const track = el('div', 'resumen-bar-track');
  const fill = el('div', 'resumen-bar-fill');
  fill.style.width = `${max > 0 ? Math.max((Number(value) / max) * 100, 2) : 0}%`;
  track.append(fill);
  row.append(head, track);
  return row;
}

function table(headers, rows) {
  const headRow = el('tr');
  for (const [text, cls] of headers) headRow.append(el('th', cls, text));
  const head = el('thead');
  head.append(headRow);
  const body = el('tbody');
  for (const cells of rows) {
    const row = el('tr');
    for (const [text, cls] of cells) row.append(el('td', cls, text));
    body.append(row);
  }
  const node = el('table', 'resumen-table');
  node.append(head, body);
  return node;
}

function statusLabel(session) {
  if (session.awaiting > 0) return 'te espera';
  if (session.running) return 'trabajando';
  return 'quieta';
}

/**
 * Dibuja el grafico con la serie activa.
 *
 * Turnos mide actividad (mensajes del usuario); tokens mide **consumo**: cada
 * ronda reenvia el contexto, asi que `tokens_in` es lo que se factura, no el
 * tamano del contenido.
 */
export function drawChart() {
  if (!chartEl || !lastData) return;
  const days = Array.isArray(lastData.turns.days) ? lastData.turns.days : [];
  const isTokens = chartMode === 'tokens';
  const tokenDays = Array.isArray(lastData.tokens.days) ? lastData.tokens.days : [];
  const values = isTokens ? tokenDays.map((day) => day.in) : days.map((day) => day.turns);
  const labels = (isTokens ? tokenDays : days).map((day) => dayLabel(day.date));
  const svg = values.length
    ? renderSummaryChart({
        labels,
        values,
        legend: isTokens ? 'tokens de entrada por día' : 'turnos por día',
        format: isTokens ? compactNumber : (value) => NUMBER.format(value),
      })
    : '';
  clear(chartEl);
  if (svg) chartEl.innerHTML = svg;
  else chartEl.append(el('p', 'summary', 'todavía no hay datos para mostrar.'));
  if (chartNote) {
    chartNote.textContent = isTokens
      ? 'consumo de entrada por día · cada ronda reenvía el contexto'
      : 'mensajes del usuario por día · pasá el cursor por el gráfico';
  }
  for (const [btn, active] of [
    [modeTurnsBtn, !isTokens],
    [modeTokensBtn, isTokens],
  ]) {
    if (!btn) continue;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
}

/** Pinta el snapshot de `/api/summary`. No pide nada: solo dibuja. */
export function renderSummary(data) {
  if (!cardsEl || !data) return;
  const now = Number(data.now) || Date.now();
  const delta = deltaNote(data.turns.today, data.turns.yesterday);
  clear(cardsEl);
  cardsEl.append(
    metricCard(
      'sesiones guardadas',
      NUMBER.format(data.sessions.total),
      `en ${NUMBER.format(data.sessions.projects)} ${data.sessions.projects === 1 ? 'proyecto' : 'proyectos'}`
    ),
    metricCard('turnos', NUMBER.format(data.turns.total), delta.text, delta.tone),
    metricCard('tokens', compactNumber(data.tokens.in), `${compactNumber(data.tokens.out)} de salida`),
    metricCard(
      'tools disponibles',
      NUMBER.format(data.tools.total),
      data.tools.ask ? `${NUMBER.format(data.tools.ask)} piden aprobación` : `modo ${data.tools.mode}`,
      data.tools.ask ? 'warn' : ''
    )
  );

  lastData = data;
  drawChart();
  if (whenEl) {
    const time = new Date(now).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
    whenEl.textContent = `Local · ${window.location.origin} · datos reales · actualizado ${time}`;
  }

  if (toolsEl) {
    clear(toolsEl);
    const tools = Array.isArray(data.topTools) ? data.topTools : [];
    if (!tools.length) toolsEl.append(el('p', 'summary', 'todavía no hay llamadas a tools.'));
    else {
      const max = Math.max(...tools.map((tool) => tool.count));
      for (const tool of tools) toolsEl.append(barRow(tool.name, tool.count, max, NUMBER.format(tool.count)));
    }
  }

  if (contextEl) {
    clear(contextEl);
    const sessions = Array.isArray(data.recentSessions) ? data.recentSessions : [];
    const withTokens = sessions.filter((session) => (session.tokens?.in ?? 0) > 0);
    if (!withTokens.length) contextEl.append(el('p', 'summary', 'todavía no hay tokens medidos.'));
    else {
      const max = Math.max(...withTokens.map((session) => session.tokens.in));
      for (const session of withTokens) {
        contextEl.append(barRow(session.title || '(sin título)', session.tokens.in, max, compactNumber(session.tokens.in)));
      }
    }
  }

  if (sessionsEl) {
    clear(sessionsEl);
    const sessions = Array.isArray(data.recentSessions) ? data.recentSessions : [];
    if (!sessions.length) sessionsEl.append(el('p', 'summary', 'todavía no hay sesiones.'));
    else {
      sessionsEl.append(
        table(
          [
            ['sesión', ''],
            ['proyecto', ''],
            ['modelo', ''],
            ['estado', ''],
            ['última actividad', 'num'],
          ],
          sessions.map((session) => [
            [session.title || '(sin título)', 'resumen-title'],
            [baseName(session.cwd), 'resumen-cwd'],
            [session.model || '—', 'resumen-model'],
            [statusLabel(session), `resumen-status${session.awaiting > 0 ? ' warn' : session.running ? ' live' : ''}`],
            [whenLabel(session.updatedAt, now), 'num'],
          ])
        )
      );
    }
  }

  if (projectsEl) {
    clear(projectsEl);
    const projects = Array.isArray(data.projects) ? data.projects : [];
    if (!projects.length) projectsEl.append(el('p', 'summary', 'todavía no hay proyectos con sesiones.'));
    else {
      projectsEl.append(
        table(
          [
            ['carpeta', ''],
            ['sesiones', 'num'],
            ['turnos', 'num'],
            ['última actividad', 'num'],
          ],
          projects.map((project) => [
            [project.cwd || '(sin carpeta)', 'resumen-cwd'],
            [NUMBER.format(project.sessions), 'num'],
            [NUMBER.format(project.turns), 'num'],
            [whenLabel(project.updatedAt, now), 'num'],
          ])
        )
      );
    }
  }
}

/** Trae los agregados reales de la casa y los pinta. */
export async function refreshSummary() {
  if (!cardsEl) return;
  const data = await api('/api/summary').catch(() => null);
  if (!data) {
    if (whenEl) whenEl.textContent = 'datos reales · no se pudo leer la casa';
    return;
  }
  renderSummary(data);
}

/** Tooltip del grafico: el punto trae su valor en `data-v`. */
function wireTooltip() {
  if (!chartEl || !tipEl) return;
  const hide = () => {
    tipEl.hidden = true;
  };
  chartEl.addEventListener('pointermove', (event) => {
    const hit = event.target.closest?.('.sc-hit');
    if (!hit) return hide();
    const label = hit.dataset.label;
    tipEl.textContent = `${label} · ${hit.dataset.t || NUMBER.format(Number(hit.dataset.v))}`;
    tipEl.hidden = false;
    const box = chartEl.getBoundingClientRect();
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    tipEl.style.left = `${Math.min(Math.max(x, 44), Math.max(box.width - 44, 44))}px`;
    tipEl.style.top = `${Math.max(y - 34, 0)}px`;
  });
  chartEl.addEventListener('pointerleave', hide);
}

export function wireSummary() {
  refreshBtn?.addEventListener('click', () => refreshSummary());
  const setMode = (mode) => {
    chartMode = mode;
    drawChart();
  };
  modeTurnsBtn?.addEventListener('click', () => setMode('turns'));
  modeTokensBtn?.addEventListener('click', () => setMode('tokens'));
  wireTooltip();
}
