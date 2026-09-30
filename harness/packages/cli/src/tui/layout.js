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
  const middle = `  ${state.header.provider}/${state.header.model}`;
  const right = state.streaming ? 'generando… ' : `${state.header.cwd ?? ''} `;
  const pad = Math.max(0, width - chars(left).length - chars(middle).length - chars(right).length);
  return clip(`${left}${middle}${' '.repeat(pad)}${right}`, width);
}

function statusText(state) {
  if (state.pendingAsk) return '  y = permitir  ·  n = denegar';
  if (state.streaming) return '  generando…  ·  ctrl+c cancelar';
  return '  enter enviar  ·  ↑↓ historial  ·  ctrl+l limpiar  ·  ctrl+c salir';
}

export function render(state, { cols = 80, rows = 24 } = {}) {
  const width = Math.max(30, cols);
  const viewportRows = Math.max(3, rows - 5);

  const body = buildBody(state, width);
  const viewport = body.slice(Math.max(0, body.length - viewportRows));
  while (viewport.length < viewportRows) viewport.push({ text: '', style: 'assistant' });

  const lines = [{ text: headerText(state, width), style: 'head' }, { text: '', style: 'dim' }];
  for (const entry of viewport) lines.push(entry);
  lines.push({ text: '', style: 'dim' });

  const inputIndex = lines.length;
  if (state.pendingAsk) {
    lines.push({ text: `  permitir ${state.pendingAsk.name} (${state.pendingAsk.detail})? [y/N] `, style: 'error' });
  } else {
    lines.push({ text: `  ❯ ${state.input}${CURSOR}`, style: 'user' });
  }
  lines.push({ text: statusText(state), style: 'dim' });

  const parts = [];
  for (let i = 0; i < rows; i++) {
    const entry = lines[i] ?? { text: '', style: 'dim' };
    const style = THEME[entry.style] ?? THEME.assistant;
    parts.push(moveTo(i + 1, 1), '\x1b[2K', style(clip(entry.text, width)));
  }

  const cursorCol = state.pendingAsk ? 2 : chars(`  ❯ ${state.input}`).length + 1;
  return { frame: parts.join(''), cursor: { row: Math.min(inputIndex + 1, rows), col: cursorCol } };
}
