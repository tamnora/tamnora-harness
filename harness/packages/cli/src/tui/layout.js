// Pure renderer for the full-screen console. Returns a frame string plus the
// cursor position so the app can draw it in one write (no deps).

import { color } from '../ui/color.js';
import { moveTo } from './screen.js';

const CURSOR = '▋';

const THEME = {
  head: color.bold,
  user: color.green,
  assistant: (t) => t,
  dim: color.dim,
  tool: color.cyan,
  error: color.red,
};

const chars = (text) => Array.from(String(text ?? ''));

export function wrapText(text, width) {
  const lines = [];
  for (const paragraph of String(text ?? '').split('\n')) {
    if (!paragraph) {
      lines.push('');
      continue;
    }
    let current = [];
    for (const word of paragraph.split(' ')) {
      const wordChars = chars(word);
      if (current.length === 0) current = wordChars;
      else if (current.length + 1 + wordChars.length <= width) current = current.concat([' '], wordChars);
      else {
        lines.push(current.join(''));
        current = wordChars;
      }
      while (current.length > width) {
        lines.push(current.slice(0, width).join(''));
        current = current.slice(width);
      }
    }
    lines.push(current.join(''));
  }
  return lines;
}

function clip(text, width) {
  const arr = chars(text);
  return arr.length <= width ? text : arr.slice(0, width).join('');
}

function sanitize(text) {
  return String(text ?? '').replace(/\t/g, '    ');
}

// Una columna del diff: numero de linea dim y contenido rojo (viejo) / verde
// (nuevo) / normal (contexto). Devuelve texto con ANSI ya resuelto (raw).
function diffSide(cell, kind, numW, contentW) {
  if (!cell) return color.dim(' '.repeat(numW + 3 + contentW));
  const num = String(cell.no).padStart(numW);
  const text = clip(sanitize(cell.text), contentW);
  const pad = ' '.repeat(Math.max(0, contentW - chars(text).length));
  const sign = kind === 'del' ? '-' : kind === 'add' ? '+' : ' ';
  const paint = kind === 'del' ? color.red : kind === 'add' ? color.green : (t) => t;
  return color.dim(`${num} `) + paint(`${sign} ${text}`) + pad;
}

// Arma las lineas del diff lado a lado. Devuelve null si el ancho es muy chico
// (en ese caso el que llama cae al diff de una sola columna).
function buildDiff(diff, width) {
  const indent = 2;
  const mid = ' │ ';
  const maxNo = diff.reduce((m, row) => Math.max(m, row.left?.no ?? 0, row.right?.no ?? 0), 1);
  const numW = Math.max(3, String(maxNo).length);
  const colW = Math.floor((width - indent - mid.length) / 2);
  const contentW = colW - numW - 3;
  if (contentW < 6) return null;

  const out = [];
  for (const row of diff) {
    if (row.type === 'skip') {
      out.push({ text: `${' '.repeat(indent)}${color.dim('…')}`, raw: true });
      continue;
    }
    const leftKind = row.type === 'add' ? 'blank' : row.type === 'ctx' ? 'ctx' : 'del';
    const rightKind = row.type === 'del' ? 'blank' : row.type === 'ctx' ? 'ctx' : 'add';
    const line =
      ' '.repeat(indent) +
      diffSide(row.left, leftKind, numW, contentW) +
      color.dim(mid) +
      diffSide(row.right, rightKind, numW, contentW);
    out.push({ text: line, raw: true });
  }
  return out;
}

const TOOL_LABELS = { write: 'Write', edit: 'Edit' };

function buildBody(state, width) {
  const out = [];
  for (const message of state.messages) {
    if (message.role === 'user') {
      for (const line of wrapText(message.text, width - 2)) out.push({ text: `  ${line}`, style: 'user' });
      continue;
    }
    if (message.reasoning) {
      for (const line of wrapText(message.reasoning, width - 4)) out.push({ text: `  · ${line}`, style: 'dim' });
    }
    if (message.text) {
      for (const line of wrapText(message.text, width - 2)) out.push({ text: `  ${line}`, style: 'assistant' });
    }
    for (const tool of message.tools ?? []) {
      const diff = tool.diff?.length ? buildDiff(tool.diff, width) : null;
      if (diff) {
        out.push({ text: `  ✎ ${TOOL_LABELS[tool.name] ?? tool.name} ${tool.path ?? ''}`.trimEnd(), style: 'tool' });
        out.push(...diff);
        continue;
      }
      out.push({ text: `  ⚙ ${tool.name} ${clip(tool.args ?? '', width - 8)}`, style: 'tool' });
      if (tool.result !== undefined) {
        for (const line of wrapText(tool.result, width - 6)) out.push({ text: `    → ${line}`, style: 'dim' });
      }
    }
  }
  return out;
}

function headerText(state, width) {
  const left = `  ❯ tamnora`;
  const middle = `  ${state.header.provider}/${state.header.model}${state.header.effort ? ` · ${state.header.effort}` : ''}`;
  const tokens = state.tokens?.prompt ? `  ctx ${formatK(state.tokens.prompt)}` : '';
  const right = state.streaming ? `generando…${tokens} ` : `${state.header.cwd ?? ''}${tokens} `;
  const pad = Math.max(0, width - chars(left).length - chars(middle).length - chars(right).length);
  return clip(`${left}${middle}${' '.repeat(pad)}${right}`, width);
}

function formatK(n) {
  const value = Number(n) || 0;
  return value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value);
}

function statusText(state) {
  if (state.pendingAsk) return '  y = permitir  ·  n = denegar';
  if (state.streaming) return '  generando…  ·  ctrl+c cancelar';
  return '  enter enviar  ·  ↑↓ historial  ·  ←→ editar  ·  pgup/pgdn scroll  ·  ctrl+l limpiar  ·  ctrl+c salir';
}

export function render(state, { cols = 80, rows = 24 } = {}) {
  const width = Math.max(30, cols);
  const viewportRows = Math.max(3, rows - 5);

  const body = buildBody(state, width);
  const scroll = Math.max(0, state.scroll ?? 0);
  const end = Math.max(0, body.length - scroll);
  const start = Math.max(0, end - viewportRows);
  const viewport = body.slice(start, end);
  while (viewport.length < viewportRows) viewport.push({ text: '', style: 'assistant' });

  const lines = [{ text: headerText(state, width), style: 'head' }, { text: '', style: 'dim' }];
  for (const entry of viewport) lines.push(entry);
  lines.push({ text: '', style: 'dim' });

  const inputIndex = lines.length;
  const inputChars = chars(state.input ?? '');
  const cursorPos = Math.max(0, Math.min(state.inputCursor ?? inputChars.length, inputChars.length));
  const before = inputChars.slice(0, cursorPos).join('');
  const after = inputChars.slice(cursorPos).join('');
  if (state.pendingAsk) {
    lines.push({ text: `  permitir ${state.pendingAsk.name} (${state.pendingAsk.detail})? [y/N] `, style: 'error' });
  } else {
    lines.push({ text: `  ❯ ${before}${CURSOR}${after}`, style: 'user' });
  }
  lines.push({ text: statusText(state), style: 'dim' });

  const parts = [];
  for (let i = 0; i < rows; i++) {
    const entry = lines[i] ?? { text: '', style: 'dim' };
    parts.push(moveTo(i + 1, 1), '\x1b[2K');
    if (entry.raw) parts.push(entry.text);
    else {
      const style = THEME[entry.style] ?? THEME.assistant;
      parts.push(style(clip(entry.text, width)));
    }
  }

  const cursorCol = state.pendingAsk ? 2 : Math.min(width, chars(`  ❯ ${before}`).length + 1);
  return { frame: parts.join(''), cursor: { row: Math.min(inputIndex + 1, rows), col: cursorCol } };
}
