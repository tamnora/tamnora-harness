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

// Superficies que se derivan del fondo propio: pintan tarjetas, barra lateral,
// bloques de código y modales.
const SURFACE_VARS = ['--panel', '--rail', '--theirs', '--solid'];
// Tinta: colores con tono propio que tienen que acompañar al fondo elegido.
const INK_VARS = [
  '--text',
  '--muted',
  '--accent',
  '--mine',
  '--accent-soft',
  '--mine-soft',
  '--muted-soft',
  '--tok-comment',
  '--tok-string',
  '--tok-number',
  '--tok-keyword',
  '--tok-tag',
  '--tok-attr',
  '--tok-selector',
  '--tok-punct',
];
// Estados: significan algo (ok/error/aviso/info) y no cambian de tono; solo se
// les ajusta la luminosidad si el fondo nuevo les quita contraste.
const STATUS_VARS = ['--danger', '--ok', '--warn', '--info', '--live'];
const CUSTOM_VARS = ['--bg', '--page-bg', ...SURFACE_VARS, ...INK_VARS, '--primary-fg', ...STATUS_VARS];
const READ_VARS = ['--bg', ...SURFACE_VARS, ...INK_VARS, '--primary-fg', ...STATUS_VARS];

// Pares que no se pueden romper: son los mismos pisos WCAG que valida
// `test/themes.test.js` sobre los temas de fábrica (7:1 principal, 4.5:1 UI).
const INK_GUARDS = {
  '--text': [['bg', 7], ['panelSolid', 7]],
  '--muted': [['bg', 4.5], ['panelSolid', 4.5], ['theirs', 4.5]],
  '--accent': [['bg', 4.5], ['panelSolid', 4.5]],
  '--mine': [['bg', 4.5]],
};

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

function rotateHue(color, delta) {
  const { h, s, l } = rgbToHsl(color);
  return { ...hslToRgb((h + delta + 1) % 1, s, l), a: color.a };
}

function formatColor(color) {
  if (color.a >= 1) return `rgb(${color.r}, ${color.g}, ${color.b})`;
  return `rgba(${color.r}, ${color.g}, ${color.b}, ${Math.round(color.a * 1000) / 1000})`;
}

/** Pinta `top` (con alfa) sobre `base` opaco: así se mide el panel de vidrio. */
function flatten(top, base) {
  const a = top.a;
  return {
    r: Math.round(top.r * a + base.r * (1 - a)),
    g: Math.round(top.g * a + base.g * (1 - a)),
    b: Math.round(top.b * a + base.b * (1 - a)),
    a: 1,
  };
}

function channelLuminance(value) {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(color) {
  return 0.2126 * channelLuminance(color.r) + 0.7152 * channelLuminance(color.g) + 0.0722 * channelLuminance(color.b);
}

/** Relación de contraste WCAG entre dos colores (1 a 21). */
export function contrastRatio(a, b) {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * Mueve la luminosidad (nunca el tono) hasta que el color cumpla todos los pares
 * de contraste. Si no hay luminosidad que los cumpla, cae a blanco o negro, que
 * es el mejor contraste posible contra el primer par.
 */
function ensureContrasts(color, pairs) {
  if (pairs.every(([against, min]) => contrastRatio(color, against) >= min)) return color;
  const hsl = rgbToHsl(color);
  const preferred = hsl.l >= rgbToHsl(pairs[0][0]).l ? 1 : -1;
  for (let step = 1; step <= 60; step += 1) {
    for (const dir of [preferred, -preferred]) {
      const l = hsl.l + dir * step * 0.015;
      if (l < 0 || l > 1) continue;
      const candidate = { ...hslToRgb(hsl.h, hsl.s, l), a: color.a };
      if (pairs.every(([against, min]) => contrastRatio(candidate, against) >= min)) return candidate;
    }
  }
  const white = { r: 255, g: 255, b: 255, a: 1 };
  const black = { r: 0, g: 0, b: 0, a: 1 };
  return contrastRatio(white, pairs[0][0]) >= contrastRatio(black, pairs[0][0]) ? white : black;
}

/**
 * Recolorea el tema entero a partir de un fondo propio. Las superficies conservan
 * su `alpha` (el vidrio) y el salto de luminosidad respecto del fondo; la tinta
 * (texto, secundarios, acentos y sintaxis) se rota al tono elegido y después se
 * corrige en luminosidad para no bajar de los pisos de contraste. Los estados
 * (ok/error/aviso/info) mantienen su tono: significan algo.
 */
export function deriveCustomVars(base, customHex) {
  const hex = normalizeBg(customHex);
  const baseBg = base && base['--bg'] ? base['--bg'] : null;
  if (!hex || !baseBg) return null;
  const target = rgbToHsl(parseCssColor(hex));
  const origin = rgbToHsl(baseBg);
  const deltaL = target.l - origin.l;
  // Un fondo gris no tiene tono: no tiene sentido forzar los acentos hacia el rojo.
  const deltaH = target.s < 0.02 ? 0 : target.h - origin.h;

  const bg = { ...parseCssColor(hex), a: 1 };
  const derived = { bg, panel: null, rail: null, theirs: null, solid: null, accent: null };
  const vars = { '--bg': hex, '--page-bg': hex };

  for (const name of SURFACE_VARS) {
    const surface = base[name];
    if (!surface) continue;
    const rgb = hslToRgb(target.h, target.s, clamp01(rgbToHsl(surface).l + deltaL));
    const color = { ...rgb, a: surface.a };
    vars[name] = formatColor(color);
    derived[name.slice(2)] = color;
  }
  if (derived.panel) derived.panelSolid = flatten(derived.panel, bg);

  for (const name of INK_VARS) {
    const ink = base[name];
    if (!ink) continue;
    let color = rotateHue(ink, deltaH);
    const guards = INK_GUARDS[name];
    if (guards) {
      color = ensureContrasts(
        color,
        guards.map(([key, min]) => [derived[key], min])
      );
    } else if (name.startsWith('--tok-')) {
      color = ensureContrasts(color, [[derived.solid, 3]]);
    }
    vars[name] = formatColor(color);
    derived[name.slice(2)] = color;
  }

  // El texto de los botones de acento se elige según el acento resultante.
  if (derived.accent && base['--primary-fg']) {
    let primary = rotateHue(base['--primary-fg'], deltaH);
    const white = { r: 255, g: 255, b: 255, a: 1 };
    const black = { r: 0, g: 0, b: 0, a: 1 };
    if (contrastRatio(derived.accent, primary) < 4.5) {
      primary = contrastRatio(derived.accent, white) >= contrastRatio(derived.accent, black) ? white : black;
    }
    vars['--primary-fg'] = formatColor(primary);
  }

  for (const name of STATUS_VARS) {
    const color = base[name];
    if (!color) continue;
    const min = name === '--live' ? 3 : 4.5;
    vars[name] = formatColor(ensureContrasts(color, [[bg, min]]));
  }
  return vars;
}

/** Aviso cuando el color elegido invierte la paleta o deja el contraste al límite. */
export function backgroundHint(scheme, value) {
  const hex = normalizeBg(value);
  if (!hex) return '';
  const { l } = rgbToHsl(parseCssColor(hex));
  if (l > 0.72 || l < 0.28) {
    if (scheme === 'light' && l > 0.72) return '';
    if (scheme === 'dark' && l < 0.28) return '';
    return scheme === 'light'
      ? 'ese fondo es oscuro para un tema claro: la paleta se va a oscurecer para mantener el contraste.'
      : 'ese fondo es claro para un tema oscuro: la paleta se va a aclarar para mantener el contraste.';
  }
  return 'un fondo a mitad de tono deja poco contraste: el texto va a quedar justo.';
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

function readThemeColors(root) {
  const style = getComputedStyle(root);
  const base = {};
  for (const name of READ_VARS) {
    base[name] = parseCssColor(style.getPropertyValue(name));
  }
  return base;
}

/**
 * Aplica (o quita) el fondo propio del esquema activo. Se leen las superficies
 * del tema *antes* de pisarlas: por eso primero se limpian los overrides.
 */
function applyCustomBackground(root, customHex) {
  for (const name of CUSTOM_VARS) root.style.removeProperty(name);
  root.removeAttribute('data-bg-custom');
  if (!customHex || typeof getComputedStyle !== 'function') return null;
  const vars = deriveCustomVars(readThemeColors(root), customHex);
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
