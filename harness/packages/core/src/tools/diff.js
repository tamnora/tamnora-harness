/**
 * Diff de lineas minimo (sin dependencias) para mostrar que cambio write/edit.
 * Produce lineas con prefijo ' ' / '-' / '+', con contexto y truncado.
 */

const MAX_CELLS = 1_500_000;

function splitLines(text) {
  if (text === '' || text == null) return [];
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function computeOps(a, b) {
  const n = a.length;
  const m = b.length;
  if (n === 0) return b.map((line) => ({ t: 'add', line }));
  if (m === 0) return a.map((line) => ({ t: 'del', line }));
  if (n * m > MAX_CELLS) {
    return [
      ...a.map((line) => ({ t: 'del', line })),
      ...b.map((line) => ({ t: 'add', line })),
    ];
  }

  const dp = new Uint32Array((n + 1) * (m + 1));
  const at = (i, j) => i * (m + 1) + j;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[at(i, j)] =
        a[i] === b[j] ? dp[at(i + 1, j + 1)] + 1 : Math.max(dp[at(i + 1, j)], dp[at(i, j + 1)]);
    }
  }

  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ t: 'eq', line: a[i] });
      i++;
      j++;
    } else if (dp[at(i + 1, j)] >= dp[at(i, j + 1)]) {
      ops.push({ t: 'del', line: a[i] });
      i++;
    } else {
      ops.push({ t: 'add', line: b[j] });
      j++;
    }
  }
  while (i < n) ops.push({ t: 'del', line: a[i++] });
  while (j < m) ops.push({ t: 'add', line: b[j++] });
  return ops;
}

/**
 * @returns {string} diff con prefijos, o '' si no hay cambios; '(diff truncado)'
 *   al final si se corto por tamano.
 */
export function diffLines(oldText, newText, { context = 3, maxLines = 200 } = {}) {
  const ops = computeOps(splitLines(oldText), splitLines(newText));
  const changes = ops.map((o, idx) => (o.t === 'eq' ? -1 : idx)).filter((idx) => idx >= 0);
  if (!changes.length) return '';

  const keep = new Array(ops.length).fill(false);
  for (const idx of changes) {
    for (let j = Math.max(0, idx - context); j <= Math.min(ops.length - 1, idx + context); j++) keep[j] = true;
  }

  const out = [];
  let skipped = false;
  let truncated = false;
  for (let idx = 0; idx < ops.length; idx++) {
    if (!keep[idx]) {
      skipped = true;
      continue;
    }
    if (skipped) {
      out.push('  …');
      skipped = false;
    }
    const prefix = ops[idx].t === 'add' ? '+' : ops[idx].t === 'del' ? '-' : ' ';
    out.push(`${prefix} ${ops[idx].line}`);
    if (out.length >= maxLines) {
      truncated = true;
      break;
    }
  }
  if (truncated) out.push('  … (diff truncado)');
  return out.join('\n');
}

/**
 * Diff estructurado para una vista lado a lado (dos columnas): devuelve filas
 * con la linea vieja (izquierda) y la nueva (derecha) ya numeradas. Las
 * supresiones y adiciones de un mismo bloque se emparejan en la misma fila.
 *
 * @returns {Array<{type:'ctx'|'mod'|'del'|'add'|'skip', left:({no:number,text:string}|null), right:({no:number,text:string}|null)}>}
 *   [] si no hay cambios.
 */
export function diffRows(oldText, newText, { context = 3, maxRows = 400 } = {}) {
  const ops = computeOps(splitLines(oldText), splitLines(newText));
  const changes = ops.map((o, idx) => (o.t === 'eq' ? -1 : idx)).filter((idx) => idx >= 0);
  if (!changes.length) return [];

  const keep = new Array(ops.length).fill(false);
  for (const idx of changes) {
    for (let j = Math.max(0, idx - context); j <= Math.min(ops.length - 1, idx + context); j++) keep[j] = true;
  }

  const rows = [];
  let oldNo = 1;
  let newNo = 1;
  let pending = [];
  let skipped = false;

  const flush = () => {
    const dels = pending.filter((p) => p.t === 'del');
    const adds = pending.filter((p) => p.t === 'add');
    const total = Math.max(dels.length, adds.length);
    for (let i = 0; i < total; i++) {
      const d = dels[i] ?? null;
      const a = adds[i] ?? null;
      rows.push({
        type: d && a ? 'mod' : d ? 'del' : 'add',
        left: d ? { no: d.no, text: d.line } : null,
        right: a ? { no: a.no, text: a.line } : null,
      });
    }
    pending = [];
  };

  for (let idx = 0; idx < ops.length; idx++) {
    const op = ops[idx];
    if (op.t === 'eq') {
      flush();
      if (keep[idx]) {
        rows.push({ type: 'ctx', left: { no: oldNo, text: op.line }, right: { no: newNo, text: op.line } });
        skipped = false;
      } else if (!skipped) {
        rows.push({ type: 'skip', left: null, right: null });
        skipped = true;
      }
      oldNo++;
      newNo++;
    } else if (op.t === 'del') {
      pending.push({ t: 'del', line: op.line, no: oldNo++ });
    } else {
      pending.push({ t: 'add', line: op.line, no: newNo++ });
    }
  }
  flush();

  if (rows.length > maxRows) {
    return rows.slice(0, maxRows).concat({ type: 'skip', left: null, right: null });
  }
  return rows;
}
