// Lee los temas de `public/styles.css` tal como los ve el navegador y calcula
// contraste WCAG. Sirve a los tests de temas: no hay DOM, se parsea el texto.
import { readFileSync } from 'node:fs';

const CSS_URL = new URL('../public/styles.css', import.meta.url);

export function readStyles() {
  return readFileSync(CSS_URL, 'utf8').replace(/\r\n/g, '\n');
}

function parseVars(body) {
  const vars = {};
  for (const m of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) vars[m[1]] = m[2].trim();
  return vars;
}

/** `{ root: {...}, themes: { paper: {...}, ... } }` con las variables declaradas en cada bloque. */
export function parseThemeBlocks(css = readStyles()) {
  const root = css.match(/(^|\n):root \{\n([\s\S]*?)\n\}/);
  if (!root) throw new Error('no encontre :root');
  const themes = {};
  for (const m of css.matchAll(/^html\[data-theme='([a-z-]+)'\] \{\n([\s\S]*?)\n\}/gm)) {
    themes[m[1]] = parseVars(m[2]);
  }
  return { root: parseVars(root[2]), themes };
}

/** Variables resueltas de un tema: las de `:root` pisadas por las del tema. */
export function resolveTheme(id, blocks = parseThemeBlocks()) {
  if (id !== 'dark' && !blocks.themes[id]) throw new Error(`tema desconocido: ${id}`);
  return { ...blocks.root, ...(blocks.themes[id] ?? {}) };
}

export function parseColor(value) {
  const text = String(value).trim();
  let m = text.match(/^#([0-9a-f]{3})$/i);
  if (m) return { r: parseInt(m[1][0] + m[1][0], 16), g: parseInt(m[1][1] + m[1][1], 16), b: parseInt(m[1][2] + m[1][2], 16), a: 1 };
  m = text.match(/^#([0-9a-f]{6})$/i);
  if (m) return { r: parseInt(m[1].slice(0, 2), 16), g: parseInt(m[1].slice(2, 4), 16), b: parseInt(m[1].slice(4, 6), 16), a: 1 };
  m = text.match(/^#([0-9a-f]{8})$/i);
  if (m) return { r: parseInt(m[1].slice(0, 2), 16), g: parseInt(m[1].slice(2, 4), 16), b: parseInt(m[1].slice(4, 6), 16), a: parseInt(m[1].slice(6, 8), 16) / 255 };
  m = text.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i);
  if (m) return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
  return null;
}

/** Pinta `top` (con alfa) sobre `base` opaco. */
export function composite(top, base) {
  const a = top.a;
  return {
    r: Math.round(top.r * a + base.r * (1 - a)),
    g: Math.round(top.g * a + base.g * (1 - a)),
    b: Math.round(top.b * a + base.b * (1 - a)),
    a: 1,
  };
}

function channel(value) {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function luminance({ r, g, b }) {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export const TOKEN_NAMES = ['comment', 'string', 'number', 'keyword', 'tag', 'attr', 'selector', 'punct'];

/**
 * Pisos de contraste de un tema ya resuelto. Texto de interfaz: AA (4.5). Texto
 * principal: 7 (AAA). Colores de sintaxis: 3, porque son un apoyo visual sobre un
 * bloque de codigo y no el texto que se lee.
 */
export function contrastChecks(vars) {
  const color = (name) => {
    const parsed = parseColor(vars[name]);
    if (!parsed) throw new Error(`color ilegible en ${name}: ${vars[name]}`);
    return parsed;
  };
  const bg = color('--bg');
  const panel = composite(color('--panel'), bg);
  const theirs = color('--theirs');
  const solid = color('--solid');
  const checks = [
    { name: 'text/bg', vars: ['--text', '--bg'], ratio: contrast(color('--text'), bg), min: 7 },
    { name: 'text/panel', vars: ['--text', '--panel'], ratio: contrast(color('--text'), panel), min: 7 },
    { name: 'muted/bg', vars: ['--muted', '--bg'], ratio: contrast(color('--muted'), bg), min: 4.5 },
    { name: 'muted/panel', vars: ['--muted', '--panel'], ratio: contrast(color('--muted'), panel), min: 4.5 },
    { name: 'muted/theirs', vars: ['--muted', '--theirs'], ratio: contrast(color('--muted'), theirs), min: 4.5 },
    { name: 'accent/bg', vars: ['--accent', '--bg'], ratio: contrast(color('--accent'), bg), min: 4.5 },
    { name: 'primary-fg/accent', vars: ['--primary-fg', '--accent'], ratio: contrast(color('--primary-fg'), color('--accent')), min: 4.5 },
  ];
  for (const status of ['danger', 'ok', 'warn', 'info']) {
    checks.push({ name: `${status}/bg`, vars: [`--${status}`, '--bg'], ratio: contrast(color(`--${status}`), bg), min: 4.5 });
  }
  // Indicador grafico (mic/manos libres activos): componente de interfaz, 3:1.
  checks.push({ name: 'live/bg', vars: ['--live', '--bg'], ratio: contrast(color('--live'), bg), min: 3 });
  for (const token of TOKEN_NAMES) {
    checks.push({ name: `tok-${token}/solid`, vars: [`--tok-${token}`, '--solid'], ratio: contrast(color(`--tok-${token}`), solid), min: 3 });
  }
  return checks;
}

/** Relacion de contraste WCAG entre dos colores opacos (1 a 21). */
export function contrast(foreground, background) {
  const l1 = luminance(foreground);
  const l2 = luminance(background);
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}
