// Colores ANSI (SGR) de la salida de un proceso, como tramos de texto.
//
// `npm run build` (Vite, y en Windows siempre) escribe codigos de escape en el
// stdout aunque lo lean por un pipe: en un `<pre>` con `textContent` eso se ve
// como `[36m` con un caracter de control adelante. Aca se interpretan y se
// devuelven tramos con la clase CSS (o el color, para 256/truecolor) de cada
// uno; el DOM lo arma quien llama, sin `innerHTML`.
//
// Es puro (sin DOM) para poder testearlo en Node, como `chatFormat.js`.
// Parpadeo (5/6) e inverso (7) se ignoran a proposito: no se pueden representar
// bien con CSS y pintarlos mal es peor que dejarlos en el color normal.

// Los 8 colores y sus versiones claras. Los nombres son los de ANSI.
const BASE = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];

/** Nombre de la variable/clase de un color de la paleta de 16. */
function paletteName(index) {
  return index < 8 ? BASE[index] : `bright-${BASE[index - 8]}`;
}

/** Color de la paleta xterm de 256 (0-15 por nombre, el resto en RGB). */
function xtermColor(n) {
  if (n < 16) return { name: paletteName(n) };
  if (n < 232) {
    const levels = [0, 95, 135, 175, 215, 255];
    const i = n - 16;
    const r = levels[Math.floor(i / 36)];
    const g = levels[Math.floor((i % 36) / 6)];
    const b = levels[i % 6];
    return { rgb: `rgb(${r}, ${g}, ${b})` };
  }
  const v = 8 + (n - 232) * 10;
  return { rgb: `rgb(${v}, ${v}, ${v})` };
}

// SGR (`ESC [ ... m`) se interpreta; el resto de las CSI y las OSC (titulos de
// terminal) se descartan para que no queden como basura visible.
// eslint-disable-next-line no-control-regex
const ESCAPE_RE = /\x1b\[([0-?]*[ -/]*)([@-~])|\x1b\][\s\S]*?(?:\x07|\x1b\\)|\x1b/g;

/** Los parametros de un SGR como numeros (`1;31` -> [1, 31], vacio -> [0]). */
function sgrCodes(params) {
  if (!params.trim()) return [0];
  return params.split(';').map((part) => Number(part) || 0);
}

function emptyState() {
  return { bold: false, dim: false, italic: false, underline: false, strike: false, fg: null, bg: null };
}

/** Aplica los codigos SGR al estado (in place). */
function applySgr(state, codes) {
  for (let i = 0; i < codes.length; i += 1) {
    const code = codes[i];
    if (code === 0) Object.assign(state, emptyState());
    else if (code === 1) state.bold = true;
    else if (code === 2) state.dim = true;
    else if (code === 3) state.italic = true;
    else if (code === 4) state.underline = true;
    else if (code === 9) state.strike = true;
    else if (code === 21 || code === 22) {
      state.bold = false;
      state.dim = false;
    } else if (code === 23) state.italic = false;
    else if (code === 24) state.underline = false;
    else if (code === 29) state.strike = false;
    else if (code >= 30 && code <= 37) state.fg = { name: paletteName(code - 30) };
    else if (code === 39) state.fg = null;
    else if (code >= 40 && code <= 47) state.bg = { name: paletteName(code - 40) };
    else if (code === 49) state.bg = null;
    else if (code >= 90 && code <= 97) state.fg = { name: paletteName(code - 90 + 8) };
    else if (code >= 100 && code <= 107) state.bg = { name: paletteName(code - 100 + 8) };
    else if (code === 38 || code === 48) {
      const modo = codes[i + 1];
      let color = null;
      if (modo === 5 && codes[i + 2] !== undefined) {
        color = xtermColor(codes[i + 2]);
        i += 2;
      } else if (modo === 2 && codes[i + 4] !== undefined) {
        const rgb = codes.slice(i + 2, i + 5).map((v) => Math.min(255, Math.max(0, v)));
        color = { rgb: `rgb(${rgb.join(', ')})` };
        i += 4;
      }
      if (color) {
        if (code === 38) state.fg = color;
        else state.bg = color;
      }
    }
  }
}

/** Clases CSS que representan el estado (lo que no es color va como clase). */
function stateClasses(state) {
  const classes = [];
  if (state.bold) classes.push('ansi-bold');
  if (state.dim) classes.push('ansi-dim');
  if (state.italic) classes.push('ansi-italic');
  if (state.underline) classes.push('ansi-underline');
  if (state.strike) classes.push('ansi-strike');
  if (state.fg?.name) classes.push(`ansi-fg-${state.fg.name}`);
  if (state.bg?.name) classes.push(`ansi-bg-${state.bg.name}`);
  return classes;
}

/**
 * El texto con las secuencias ANSI afuera: es lo que se ve.
 * @param {string} text
 * @returns {string}
 */
export function ansiText(text) {
  return String(text ?? '').replace(ESCAPE_RE, '');
}

/** True si el texto trae algun caracter de escape. */
export function hasAnsi(text) {
  return String(text ?? '').includes('\x1b');
}

/**
 * Tramos de texto con su estilo.
 * @param {string} text
 * @returns {Array<{ text: string, classes: string[], fg?: string, bg?: string }>}
 *   `fg`/`bg` solo vienen cuando el color no es de la paleta de 16 (256 o truecolor):
 *   se aplican como color en linea.
 */
export function ansiRuns(text) {
  const source = String(text ?? '');
  const runs = [];
  const state = emptyState();
  let last = 0;

  const push = (value) => {
    if (!value) return;
    const classes = stateClasses(state);
    const run = { text: value, classes };
    if (state.fg?.rgb) run.fg = state.fg.rgb;
    if (state.bg?.rgb) run.bg = state.bg.rgb;
    const prev = runs[runs.length - 1];
    const mismo =
      prev &&
      prev.classes.join(' ') === run.classes.join(' ') &&
      prev.fg === run.fg &&
      prev.bg === run.bg;
    if (mismo) prev.text += value;
    else runs.push(run);
  };

  ESCAPE_RE.lastIndex = 0;
  let m;
  while ((m = ESCAPE_RE.exec(source))) {
    push(source.slice(last, m.index));
    last = ESCAPE_RE.lastIndex;
    if (m[2] === 'm') applySgr(state, sgrCodes(m[1]));
  }
  push(source.slice(last));
  return runs;
}
