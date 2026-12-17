// Apariencia de la consola: dos temas (claro/oscuro) con tres colores editables
// por tema (fondo, texto, acento). El resto de la paleta se deriva para que no
// desentone. Los ids de tema deben coincidir con src/lib/appearance.js y con los
// bloques de styles.css.

export const THEMES = [
  {
    id: 'light',
    label: 'Claro',
    scheme: 'light',
    metaColor: '#f5efe2',
    colors: { bg: '#f5efe2', text: '#20211d', accent: '#b14f2c' },
  },
  {
    id: 'dark',
    label: 'Oscuro',
    scheme: 'dark',
    metaColor: '#211912',
    colors: { bg: '#211912', text: '#f0e5d2', accent: '#e0a878' },
  },
];

// Ids de los presets viejos: se migran al tema de su esquema.
const LEGACY_THEME_IDS = { paper: 'light', github: 'light', mocha: 'dark' };

export const COLOR_KEYS = ['bg', 'text', 'accent'];

const SANS_FALLBACK = 'system-ui, "Segoe UI", Arial, sans-serif';
const SERIF_FALLBACK = 'Georgia, "Times New Roman", serif';
const MONO_FALLBACK = 'ui-monospace, "Cascadia Code", "SF Mono", Consolas, monospace';

export const FONT_PRESETS = [
  {
    id: 'clasico',
    label: 'Clásico · Manrope / Libre Baskerville / DM Mono',
    sans: `Manrope, ${SANS_FALLBACK}`,
    serif: `"Libre Baskerville", ${SERIF_FALLBACK}`,
    mono: '"DM Mono", ui-monospace, "Cascadia Code", "JetBrains Mono", "SF Mono", Consolas, monospace',
    google: 'family=DM+Mono:wght@400;500&family=Libre+Baskerville:wght@400;700&family=Manrope:wght@400;500;600;700',
  },
  {
    id: 'sistema',
    label: 'Sistema · sin fuentes externas',
    sans: 'system-ui, "Segoe UI", Arial, sans-serif',
    serif: SERIF_FALLBACK,
    mono: MONO_FALLBACK,
    google: null,
  },
  {
    id: 'inter',
    label: 'Inter · Inter / Source Serif 4 / JetBrains Mono',
    sans: `Inter, ${SANS_FALLBACK}`,
    serif: `"Source Serif 4", ${SERIF_FALLBACK}`,
    mono: `"JetBrains Mono", ${MONO_FALLBACK}`,
    google:
      'family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&family=Source+Serif+4:opsz,wght@8..60,400;8..60,700',
  },
  {
    id: 'roboto',
    label: 'Roboto · Roboto / Roboto Serif / Roboto Mono',
    sans: `Roboto, ${SANS_FALLBACK}`,
    serif: `"Roboto Serif", ${SERIF_FALLBACK}`,
    mono: `"Roboto Mono", ${MONO_FALLBACK}`,
    google:
      'family=Roboto:wght@400;500;600;700&family=Roboto+Mono:wght@400;500&family=Roboto+Serif:opsz,wght@8..144,400;8..144,700',
  },
  {
    id: 'google-sans',
    label: 'Google Sans · Google Sans / Source Serif 4 / Google Sans Code',
    sans: `"Google Sans", ${SANS_FALLBACK}`,
    serif: `"Source Serif 4", ${SERIF_FALLBACK}`,
    mono: `"Google Sans Code", ${MONO_FALLBACK}`,
    google:
      'family=Google+Sans:wght@400;500;700&family=Google+Sans+Code:wght@400;500&family=Source+Serif+4:opsz,wght@8..60,400;8..60,700',
  },
  {
    id: 'montserrat',
    label: 'Montserrat · Montserrat / Source Serif 4 / JetBrains Mono',
    sans: `Montserrat, ${SANS_FALLBACK}`,
    serif: `"Source Serif 4", ${SERIF_FALLBACK}`,
    mono: `"JetBrains Mono", ${MONO_FALLBACK}`,
    google:
      'family=JetBrains+Mono:wght@400;500&family=Montserrat:wght@400;500;600;700&family=Source+Serif+4:opsz,wght@8..60,400;8..60,700',
  },
  {
    id: 'poppins',
    label: 'Poppins · Poppins / Lora / JetBrains Mono',
    sans: `Poppins, ${SANS_FALLBACK}`,
    serif: `Lora, ${SERIF_FALLBACK}`,
    mono: `"JetBrains Mono", ${MONO_FALLBACK}`,
    google: 'family=JetBrains+Mono:wght@400;500&family=Lora:wght@400;700&family=Poppins:wght@400;500;600;700',
  },
  {
    id: 'lato',
    label: 'Lato · Lato / Libre Baskerville / JetBrains Mono',
    sans: `Lato, ${SANS_FALLBACK}`,
    serif: `"Libre Baskerville", ${SERIF_FALLBACK}`,
    mono: `"JetBrains Mono", ${MONO_FALLBACK}`,
    google:
      'family=JetBrains+Mono:wght@400;500&family=Lato:wght@400;700&family=Libre+Baskerville:wght@400;700',
  },
  {
    id: 'open-sans',
    label: 'Open Sans · Open Sans / Source Serif 4 / IBM Plex Mono',
    sans: `"Open Sans", ${SANS_FALLBACK}`,
    serif: `"Source Serif 4", ${SERIF_FALLBACK}`,
    mono: `"IBM Plex Mono", ${MONO_FALLBACK}`,
    google:
      'family=IBM+Plex+Mono:wght@400;500&family=Open+Sans:wght@400;500;600;700&family=Source+Serif+4:opsz,wght@8..60,400;8..60,700',
  },
  {
    id: 'noto-sans-jp',
    label: 'Noto Sans JP · Noto Sans JP / Noto Serif JP / Noto Sans Mono',
    sans: `"Noto Sans JP", ${SANS_FALLBACK}`,
    serif: `"Noto Serif JP", ${SERIF_FALLBACK}`,
    mono: `"Noto Sans Mono", ${MONO_FALLBACK}`,
    google:
      'family=Noto+Sans+JP:wght@400;500;700&family=Noto+Sans+Mono:wght@400;500&family=Noto+Serif+JP:wght@400;700',
  },
];

export const DEFAULTS = {
  theme: 'light',
  font: 'clasico',
  chatFont: 14.5,
  scale: 1,
  colors: { light: null, dark: null },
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
const TOKEN_VARS = [
  '--tok-comment',
  '--tok-string',
  '--tok-number',
  '--tok-keyword',
  '--tok-tag',
  '--tok-attr',
  '--tok-selector',
  '--tok-punct',
];
// Tinta con acento propio: acompaña al color de acento elegido.
const INK_VARS = ['--mine', '--accent-soft', '--mine-soft', '--muted-soft', ...TOKEN_VARS];
// Estados: significan algo (ok/error/aviso/info) y no cambian de tono; solo se
// les ajusta la luminosidad si el fondo nuevo les quita contraste.
const STATUS_VARS = ['--danger', '--ok', '--warn', '--info', '--live'];
const CUSTOM_VARS = [
  '--bg',
  '--page-bg',
  ...SURFACE_VARS,
  '--text',
  '--muted',
  '--border',
  '--accent',
  ...INK_VARS,
  '--primary-fg',
  ...STATUS_VARS,
];
const READ_VARS = [...CUSTOM_VARS];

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

function normalizeColors(value) {
  if (!value || typeof value !== 'object') return null;
  const out = {};
  for (const key of COLOR_KEYS) {
    const hex = normalizeBg(value[key]);
    if (hex) out[key] = hex;
  }
  return Object.keys(out).length ? out : null;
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

function toHex(color) {
  if (!color) return '';
  const channel = (value) => toByte(value).toString(16).padStart(2, '0');
  return `#${channel(color.r)}${channel(color.g)}${channel(color.b)}`;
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

function hueDelta(to, from) {
  let delta = to - from;
  if (delta > 0.5) delta -= 1;
  if (delta < -0.5) delta += 1;
  return delta;
}

function formatColor(color) {
  if (color.a >= 1) return `rgb(${color.r}, ${color.g}, ${color.b})`;
  return `rgba(${color.r}, ${color.g}, ${color.b}, ${Math.round(color.a * 1000) / 1000})`;
}

/** Mezcla lineal en sRGB (para los secundarios y los tintes del acento). */
function mixColors(a, b, weightA) {
  const w = clamp01(weightA);
  return {
    r: Math.round(a.r * w + b.r * (1 - w)),
    g: Math.round(a.g * w + b.g * (1 - w)),
    b: Math.round(a.b * w + b.b * (1 - w)),
    a: 1,
  };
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
 * Reconstruye la paleta del preset a partir de hasta tres colores elegidos
 * (fondo, texto, acento). Las superficies conservan su `alpha` y el salto de
 * luminosidad; el texto y el acento se usan tal cual (corrigiendo luminosidad si
 * no llegan a los pisos WCAG), y los secundarios, tintes y sintaxis se derivan
 * del fondo y del acento para que todo quede en la misma familia.
 */
export function deriveCustomVars(base, colors = {}) {
  const customBg = normalizeBg(colors.bg);
  if (colors.bg && !customBg) return null;
  const bgHex = customBg || toHex(base?.['--bg']);
  if (!base || !bgHex) return null;
  const bg = { ...parseCssColor(bgHex), a: 1 };
  const target = rgbToHsl(bg);
  const origin = base['--bg'] ? rgbToHsl(base['--bg']) : target;
  const deltaL = target.l - origin.l;
  // Un fondo gris no tiene tono: no tiene sentido forzar los acentos hacia el rojo.
  const deltaH = target.s < 0.02 ? 0 : target.h - origin.h;
  const textHex = normalizeBg(colors.text);
  const accentHex = normalizeBg(colors.accent);
  const hasText = Boolean(textHex);
  const hasAccent = Boolean(accentHex);
  const baseAccent = base['--accent'] ? rgbToHsl(base['--accent']) : null;
  const accentDelta =
    hasAccent && baseAccent ? hueDelta(rgbToHsl(parseCssColor(accentHex)).h, baseAccent.h) : deltaH;

  const text = hasText ? { ...parseCssColor(textHex), a: 1 } : rotateHue(base['--text'], deltaH);
  const accent = hasAccent ? { ...parseCssColor(accentHex), a: 1 } : rotateHue(base['--accent'], deltaH);

  const vars = { '--bg': bgHex, '--page-bg': bgHex };
  const derived = { bg, panel: null, rail: null, theirs: null, solid: null };

  for (const name of SURFACE_VARS) {
    const surface = base[name];
    if (!surface) continue;
    const rgb = hslToRgb(target.h, target.s, clamp01(rgbToHsl(surface).l + deltaL));
    const color = { ...rgb, a: surface.a };
    vars[name] = formatColor(color);
    derived[name.slice(2)] = color;
  }
  derived.panelSolid = derived.panel ? flatten(derived.panel, bg) : bg;
  const surface = (key) => derived[key] || bg;

  derived.text = ensureContrasts(text, [
    [bg, 7],
    [surface('panelSolid'), 7],
  ]);
  vars['--text'] = formatColor(derived.text);

  const mutedBase = hasText ? mixColors(derived.text, bg, 0.55) : rotateHue(base['--muted'], deltaH);
  derived.muted = ensureContrasts(mutedBase, [
    [bg, 4.5],
    [surface('panelSolid'), 4.5],
    [surface('theirs'), 4.5],
  ]);
  vars['--muted'] = formatColor(derived.muted);

  const borderAlpha = base['--border']?.a ?? 0.16;
  vars['--border'] = formatColor({
    ...(hasText ? derived.text : rotateHue(base['--border'], deltaH)),
    a: borderAlpha,
  });

  derived.accent = ensureContrasts(accent, [
    [bg, 4.5],
    [surface('panelSolid'), 4.5],
  ]);
  vars['--accent'] = formatColor(derived.accent);

  const accentSoftAlpha = base['--accent-soft']?.a ?? 0.12;
  vars['--accent-soft'] = hasAccent
    ? formatColor({ ...derived.accent, a: accentSoftAlpha })
    : formatColor(rotateHue(base['--accent-soft'], deltaH));

  const mine = ensureContrasts(rotateHue(base['--mine'], hasAccent ? accentDelta : deltaH), [[bg, 4.5]]);
  vars['--mine'] = formatColor(mine);
  vars['--mine-soft'] = formatColor({ ...mine, a: base['--mine-soft']?.a ?? 0.12 });
  vars['--muted-soft'] = formatColor({
    ...(hasText ? derived.muted : rotateHue(base['--muted-soft'], deltaH)),
    a: base['--muted-soft']?.a ?? 0.14,
  });

  for (const name of TOKEN_VARS) {
    if (!base[name]) continue;
    const color = ensureContrasts(rotateHue(base[name], hasAccent ? accentDelta : deltaH), [[surface('solid'), 3]]);
    vars[name] = formatColor(color);
  }

  // El texto de los botones de acento se elige según el acento resultante.
  if (base['--primary-fg']) {
    let primary = rotateHue(base['--primary-fg'], hasAccent ? accentDelta : deltaH);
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

/** Aviso cuando el fondo elegido invierte la paleta o deja el contraste al límite. */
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

/** Acepta `light`/`dark` y, por compatibilidad, un id de preset viejo. */
export function resolveTheme(id) {
  if (THEMES.some((t) => t.id === id)) return id;
  return LEGACY_THEME_IDS[id] ?? DEFAULTS.theme;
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

/** Tema (con su paleta base) que corresponde a un id o a su esquema. */
export function themeFor(id) {
  const theme = resolveTheme(id);
  return THEMES.find((t) => t.id === theme) ?? THEMES[0];
}

export function normalizeAppearance(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};

  const colors = {
    light: normalizeColors(value.colors?.light),
    dark: normalizeColors(value.colors?.dark),
  };
  // Compatibilidad: `bgLight`/`bgDark` era el fondo suelto de la versión anterior.
  for (const theme of THEMES) {
    const legacyBg = normalizeBg(theme.id === 'light' ? value.bgLight : value.bgDark);
    if (!legacyBg) continue;
    colors[theme.id] = { ...(colors[theme.id] || {}), bg: colors[theme.id]?.bg || legacyBg };
  }

  return {
    theme: resolveTheme(value.theme),
    font: resolveFont(value.font),
    chatFont: clampChatFont(value.chatFont),
    scale: clampScale(value.scale),
    colors,
  };
}

/** Rota entre los dos temas (claro/oscuro). */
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
    colors: stored.colors,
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
 * `vars` son las variables derivadas: `boot.js` las aplica antes del primer
 * paint, sin esperar al CSS ni al servidor.
 */
export function writeLocalAppearance(raw, vars = null) {
  const a = normalizeAppearance(raw);
  const font = FONT_PRESETS.find((f) => f.id === a.font) ?? FONT_PRESETS[0];
  const theme = themeFor(a.theme);
  lsSet(
    LS_KEY,
    JSON.stringify({
      theme: a.theme,
      scheme: theme.scheme,
      colors: a.colors,
      font: a.font,
      fontCss: { sans: font.sans, serif: font.serif, mono: font.mono },
      google: font.google,
      chatFont: a.chatFont,
      scale: a.scale,
      vars: vars && typeof vars === 'object' ? vars : null,
    })
  );
  lsSet(THEME_KEY, theme.id);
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
 * Aplica (o quita) la paleta derivada del tema activo. Se leen los colores del
 * tema *antes* de pisarlos: por eso primero se limpian los overrides.
 */
function applyPalette(root, colors) {
  for (const name of CUSTOM_VARS) root.style.removeProperty(name);
  root.removeAttribute('data-custom');
  if (!colors || typeof getComputedStyle !== 'function') return null;
  const vars = deriveCustomVars(readThemeColors(root), colors);
  if (!vars) return null;
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
  root.dataset.custom = '1';
  return vars;
}

/** Aplica tema, colores, tipografía, tamaño de chat y escala. */
export function applyAppearance(raw, { persist = true } = {}) {
  const a = normalizeAppearance(raw);
  const theme = themeFor(a.theme);
  const font = FONT_PRESETS.find((f) => f.id === a.font) ?? FONT_PRESETS[0];
  const root = document.documentElement;

  root.dataset.theme = theme.id;
  root.dataset.scheme = theme.scheme;
  const vars = applyPalette(root, a.colors[a.theme]);
  loadFontPreset(font);
  root.style.setProperty('--sans', font.sans);
  root.style.setProperty('--serif', font.serif);
  root.style.setProperty('--mono', font.mono);
  root.style.setProperty('--font', 'var(--sans)');
  root.style.setProperty('--chat-font', `${a.chatFont}px`);
  root.style.zoom = String(a.scale);

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', vars?.['--bg'] || theme.metaColor);

  if (persist) writeLocalAppearance(a, vars);
  return a;
}
