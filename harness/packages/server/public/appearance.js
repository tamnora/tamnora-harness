// Apariencia de la consola: temas (paletas), presets de tipografía y escala.
// Registro puro + helpers de aplicación. Los ids de tema/fuente deben coincidir
// con src/lib/appearance.js (validación del server).

export const THEMES = [
  { id: 'paper', label: 'Papel', scheme: 'light', metaColor: '#f5efe2' },
  { id: 'github', label: 'GitHub', scheme: 'light', metaColor: '#ffffff' },
  { id: 'dark', label: 'Oscuro', scheme: 'dark', metaColor: '#101107' },
  { id: 'mocha', label: 'Mocha', scheme: 'dark', metaColor: '#211912' },
];

export const FONT_PRESETS = [
  {
    id: 'clasico',
    label: 'Clásico · Manrope / Libre Baskerville / DM Mono',
    sans: 'Manrope, system-ui, "Segoe UI", Arial, sans-serif',
    serif: '"Libre Baskerville", Georgia, "Times New Roman", serif',
    mono: '"DM Mono", ui-monospace, "Cascadia Code", "JetBrains Mono", "SF Mono", Consolas, monospace',
    google: 'family=DM+Mono:wght@400;500&family=Libre+Baskerville:wght@400;700&family=Manrope:wght@400;500;600;700',
  },
  {
    id: 'sistema',
    label: 'Sistema · sin fuentes externas',
    sans: 'system-ui, "Segoe UI", Arial, sans-serif',
    serif: 'Georgia, "Times New Roman", serif',
    mono: 'ui-monospace, "Cascadia Code", "SF Mono", Consolas, monospace',
    google: null,
  },
];

export const DEFAULTS = {
  theme: 'paper',
  font: 'clasico',
  chatFont: 14.5,
  scale: 1,
  bgLight: '',
  bgDark: '',
};

const MIN_CHAT_FONT = 12;
const MAX_CHAT_FONT = 20;
const MIN_SCALE = 0.8;
const MAX_SCALE = 1.3;

const HEX3 = /^#[0-9a-f]{3}$/i;
const HEX6 = /^#[0-9a-f]{6}$/i;
const CSS_COLOR = /^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*(?:[,/]\s*([\d.]+)\s*)?\)$/i;

// Superficies que se derivan del fondo personalizado. `--panel`/`--rail`/`--theirs`
// y `--solid` son las que pintan tarjetas, barra lateral, bloques de código y
// modales; si solo cambiara `--bg`, quedarían con el tinte del tema anterior.
const BACKGROUND_VARS = ['--bg', '--page-bg', '--panel', '--rail', '--theirs', '--solid'];
const SURFACE_VARS = ['--panel', '--rail', '--theirs', '--solid'];

function clamp01(n) {
  return Math.min(1, Math.max(0, n));
}

function toByte(n) {
  return Math.max(0, Math.min(255, Math.round(n)));
}

/** Color de fondo personalizado: `#rgb`/`#rrggbb` normalizado, o '' si no vale. */
export function normalizeBg(value) {
  if (typeof value !== 'string') return '';
  const raw = value.trim().toLowerCase();
  if (HEX3.test(raw)) return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`;
  return HEX6.test(raw) ? raw : '';
}

/** Acepta lo que devuelve getComputedStyle: `#rgb`, `#rrggbb`, rgb() y rgba(). */
export function parseCssColor(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  const hex = normalizeBg(raw);
  if (hex) {
    return {
      r: parseInt(hex.slice(1, 3), 16),
      g: parseInt(hex.slice(3, 5), 16),
      b: parseInt(hex.slice(5, 7), 16),
      a: 1,
    };
  }
  const match = raw.match(CSS_COLOR);
  if (!match) return null;
  return {
    r: toByte(Number(match[1])),
    g: toByte(Number(match[2])),
    b: toByte(Number(match[3])),
    a: match[4] === undefined ? 1 : clamp01(Number(match[4])),
  };
}

export function rgbToHsl(color) {
  const r = color.r / 255;
  const g = color.g / 255;
  const b = color.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return { h, s, l };
}

export function hslToRgb(h, s, l) {
  if (s === 0) {
    const value = toByte(l * 255);
    return { r: value, g: value, b: value };
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return {
    r: toByte(channel(h + 1 / 3) * 255),
    g: toByte(channel(h) * 255),
    b: toByte(channel(h - 1 / 3) * 255),
  };
}

/**
 * Deriva las superficies del tema a partir de un fondo propio, conservando el
 * `alpha` de cada una (el vidrio de los paneles) y el salto de luminosidad que
 * el tema usa entre el fondo y cada superficie. El tono y la saturación salen
 * del color elegido, así el conjunto se lee como una paleta y no como parches.
 */
export function deriveSurfaceVars(base, customHex) {
  const hex = normalizeBg(customHex);
  const baseBg = base && base['--bg'] ? base['--bg'] : null;
  if (!hex || !baseBg) return null;
  const target = rgbToHsl(parseCssColor(hex));
  const origin = rgbToHsl(baseBg);
  const delta = target.l - origin.l;
  const vars = { '--bg': hex, '--page-bg': hex };
  for (const name of SURFACE_VARS) {
    const surface = base[name];
    if (!surface) continue;
    const rgb = hslToRgb(target.h, target.s, clamp01(rgbToHsl(surface).l + delta));
    const alpha = Math.round(surface.a * 1000) / 1000;
    vars[name] =
      surface.a >= 1
        ? `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`
        : `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
  }
  return vars;
}

/** Aviso cuando el color elegido no acompaña al esquema (contraste de texto). */
export function backgroundHint(scheme, value) {
  const hex = normalizeBg(value);
  if (!hex) return '';
  const { l } = rgbToHsl(parseCssColor(hex));
  if (scheme === 'light' && l < 0.7) return 'ese fondo es oscuro para un tema claro: el texto puede no leerse.';
  if (scheme === 'dark' && l > 0.3) return 'ese fondo es claro para un tema oscuro: el texto puede no leerse.';
  return '';
}

const LS_KEY = 'tamnora-console-appearance';
const THEME_KEY = 'tamnora-console-theme';

function lsGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function lsSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // storage unavailable
  }
}

export function themeIds() {
  return THEMES.map((t) => t.id);
}

export function fontIds() {
  return FONT_PRESETS.map((f) => f.id);
}

export function resolveTheme(id) {
  return THEMES.some((t) => t.id === id) ? id : DEFAULTS.theme;
}

export function resolveFont(id) {
  return FONT_PRESETS.some((f) => f.id === id) ? id : DEFAULTS.font;
}

export function clampChatFont(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULTS.chatFont;
  return Math.min(MAX_CHAT_FONT, Math.max(MIN_CHAT_FONT, Math.round(n * 2) / 2));
}

export function clampScale(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULTS.scale;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(n * 100) / 100));
}

export function normalizeAppearance(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  return {
    theme: resolveTheme(value.theme),
    font: resolveFont(value.font),
    chatFont: clampChatFont(value.chatFont),
    scale: clampScale(value.scale),
    bgLight: normalizeBg(value.bgLight),
    bgDark: normalizeBg(value.bgDark),
  };
}

export function nextTheme(id) {
  const ids = themeIds();
  const index = ids.indexOf(resolveTheme(id));
  return ids[(index + 1) % ids.length];
}

/** Lee la apariencia cacheada en localStorage (para aplicar antes del render). */
export function readLocalAppearance() {
  let data = null;
  try {
    data = JSON.parse(lsGet(LS_KEY) || 'null');
  } catch {
    data = null;
  }
  const stored = data && typeof data === 'object' ? data : {};
  return {
    theme: stored.theme ?? lsGet(THEME_KEY) ?? undefined,
    font: stored.font,
    chatFont: stored.chatFont,
    scale: stored.scale,
    bgLight: stored.bgLight,
    bgDark: stored.bgDark,
  };
}

/** Inyecta (o quita) la hoja de Google Fonts del preset elegido. */
export function loadFontPreset(preset) {
  const existing = document.getElementById('tamnora-fonts');
  if (!preset || !preset.google) {
    existing?.remove();
    return;
  }
  const href = `https://fonts.googleapis.com/css2?${preset.google}&display=swap`;
  if (!existing) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.id = 'tamnora-fonts';
    link.href = href;
    document.head.appendChild(link);
    return;
  }
  if (existing.getAttribute('href') !== href) existing.setAttribute('href', href);
}

/**
 * Guarda la apariencia resuelta en localStorage (con la tipografía ya resuelta).
 * `bgCss` son las variables derivadas del fondo propio: `boot.js` las aplica
 * antes del primer paint, sin esperar al CSS ni al servidor.
 */
export function writeLocalAppearance(raw, bgCss = null) {
  const a = normalizeAppearance(raw);
  const font = FONT_PRESETS.find((f) => f.id === a.font) ?? FONT_PRESETS[0];
  lsSet(
    LS_KEY,
    JSON.stringify({
      theme: a.theme,
      font: a.font,
      fontCss: { sans: font.sans, serif: font.serif, mono: font.mono },
      google: font.google,
      chatFont: a.chatFont,
      scale: a.scale,
      bgLight: a.bgLight,
      bgDark: a.bgDark,
      bgCss: bgCss && typeof bgCss === 'object' ? bgCss : null,
    })
  );
  lsSet(THEME_KEY, a.theme);
}

function readThemeSurfaces(root) {
  const style = getComputedStyle(root);
  const base = {};
  for (const name of ['--bg', ...SURFACE_VARS]) {
    base[name] = parseCssColor(style.getPropertyValue(name));
  }
  return base;
}

/**
 * Aplica (o quita) el fondo propio del esquema activo. Se leen las superficies
 * del tema *antes* de pisarlas: por eso primero se limpian los overrides.
 */
function applyCustomBackground(root, customHex) {
  for (const name of BACKGROUND_VARS) root.style.removeProperty(name);
  root.removeAttribute('data-bg-custom');
  if (!customHex || typeof getComputedStyle !== 'function') return null;
  const vars = deriveSurfaceVars(readThemeSurfaces(root), customHex);
  if (!vars) return null;
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
  root.dataset.bgCustom = '1';
  return vars;
}

/** Aplica tema, tipografía, tamaño de chat y escala al documento. */
export function applyAppearance(raw, { persist = true } = {}) {
  const a = normalizeAppearance(raw);
  const theme = THEMES.find((t) => t.id === a.theme) ?? THEMES[0];
  const font = FONT_PRESETS.find((f) => f.id === a.font) ?? FONT_PRESETS[0];
  const root = document.documentElement;

  root.dataset.theme = theme.id;
  root.dataset.scheme = theme.scheme;
  const custom = theme.scheme === 'dark' ? a.bgDark : a.bgLight;
  const bgCss = applyCustomBackground(root, custom);
  loadFontPreset(font);
  root.style.setProperty('--sans', font.sans);
  root.style.setProperty('--serif', font.serif);
  root.style.setProperty('--mono', font.mono);
  root.style.setProperty('--font', 'var(--sans)');
  root.style.setProperty('--chat-font', `${a.chatFont}px`);
  root.style.zoom = String(a.scale);

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', custom || theme.metaColor);

  if (persist) writeLocalAppearance(a, bgCss);
  return a;
}
