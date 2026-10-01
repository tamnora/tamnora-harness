/**
 * Diff de lineas minimo (sin dependencias) para mostrar que cambio write/edit.
 * Produce lineas con prefijo ' ' / '-' / '+', con contexto y truncado.
 */

const MAX_CELLS = 1_500_000;

function splitLines(text) {
  if (text === '' || text == null) return [];
  return String(text).replace(/\r\n/g, '\n').split('\n');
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
