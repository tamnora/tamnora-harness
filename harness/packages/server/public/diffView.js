// Diff lado a lado a partir del texto unificado de `git diff`.
//
// El parseo es puro (no toca el DOM) para poder testearlo sin navegador; el
// dibujado arma filas de dos columnas y se usa en el modal de git.

/** Lineas de cabecera del diff: no son contenido de ninguna de las dos columnas. */
const META_RE = /^(diff |index |new file|deleted file|rename |similarity |copy |dissimilarity |old mode|new mode|\+\+\+ |--- |Binary files)/;

/** `@@ -12,7 +12,9 @@ contexto` → los numeros de arranque de cada lado. */
const HUNK_RE = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/;

/**
 * Convierte el diff unificado en filas alineadas.
 *
 * Cada fila es `{ kind: 'meta'|'hunk'|'row', text?, left?, right? }` y cada celda
 * `{ no, text, kind: 'eq'|'add'|'del'|'gap' }`. Un borrado y un agregado
 * consecutivos se muestran enfrentados, que es lo que hace legible el lado a lado.
 */
export function parseUnifiedDiff(text) {
  const rows = [];
  const stats = { add: 0, del: 0 };
  let leftNo = 0;
  let rightNo = 0;
  let dels = [];
  let adds = [];

  const flush = () => {
    const ancho = Math.max(dels.length, adds.length);
    for (let i = 0; i < ancho; i += 1) {
      const del = dels[i];
      const add = adds[i];
      rows.push({
        kind: 'row',
        left: del ?? { no: null, text: '', kind: 'gap' },
        right: add ?? { no: null, text: '', kind: 'gap' },
      });
    }
    dels = [];
    adds = [];
  };

  for (const line of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    if (line === '') {
      // En un diff unificado toda linea de contenido lleva prefijo: una linea
      // vacia es el salto final del texto, no una fila.
      flush();
      continue;
    }
    const hunk = line.match(HUNK_RE);
    if (hunk) {
      flush();
      leftNo = Number(hunk[1]);
      rightNo = Number(hunk[2]);
      rows.push({ kind: 'hunk', text: line });
      continue;
    }
    if (META_RE.test(line)) {
      flush();
      rows.push({ kind: 'meta', text: line });
      continue;
    }
    if (line.startsWith('\\')) {
      // `\ No newline at end of file` cierra la linea anterior: no es contenido.
      flush();
      rows.push({ kind: 'meta', text: line });
      continue;
    }
    if (line.startsWith('-')) {
      dels.push({ no: leftNo++, text: line.slice(1), kind: 'del' });
      stats.del += 1;
      continue;
    }
    if (line.startsWith('+')) {
      adds.push({ no: rightNo++, text: line.slice(1), kind: 'add' });
      stats.add += 1;
      continue;
    }
    flush();
    const text_ = line.startsWith(' ') ? line.slice(1) : line;
    rows.push({
      kind: 'row',
      left: { no: leftNo++, text: text_, kind: 'eq' },
      right: { no: rightNo++, text: text_, kind: 'eq' },
    });
  }
  flush();
  return { rows, stats };
}

/** Con pocos px de ancho dos columnas no se leen: ahi manda el diff unificado. */
export function defaultDiffView(width) {
  return Number(width) > 820 ? 'sides' : 'unified';
}

function cellNode(cell) {
  const wrap = document.createElement('div');
  wrap.className = `diff-cell diff-${cell.kind}`;
  const no = document.createElement('span');
  no.className = 'diff-no';
  no.textContent = cell.no == null ? '' : String(cell.no);
  const body = document.createElement('span');
  body.className = 'diff-text';
  body.textContent = cell.text;
  wrap.append(no, body);
  return wrap;
}

/** Dibuja las filas en `node` (una fila = dos celdas enfrentadas). */
export function renderSideBySide(node, rows) {
  if (!node) return;
  node.textContent = '';
  const frag = document.createDocumentFragment();
  for (const row of rows) {
    if (row.kind === 'meta' || row.kind === 'hunk') {
      const line = document.createElement('div');
      line.className = row.kind === 'hunk' ? 'diff-hunk' : 'diff-file';
      line.textContent = row.text;
      frag.appendChild(line);
      continue;
    }
    const line = document.createElement('div');
    line.className = 'diff-row';
    line.append(cellNode(row.left), cellNode(row.right));
    frag.appendChild(line);
  }
  node.appendChild(frag);
}
