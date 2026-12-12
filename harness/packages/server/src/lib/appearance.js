// Apariencia de la consola (app.json -> appearance): dos temas (claro/oscuro)
// con presets de paleta y tres colores editables (fondo, texto, acento).
// Los ids deben coincidir con public/appearance.js; acá solo se valida y acota.

export const THEME_IDS = ['light', 'dark'];

export const PRESET_IDS = ['paper', 'github', 'dark', 'mocha'];

const PRESET_SCHEMES = { paper: 'light', github: 'light', dark: 'dark', mocha: 'dark' };

export const COLOR_KEYS = ['bg', 'text', 'accent'];

export const FONT_IDS = ['clasico', 'sistema'];

const DEFAULTS = {
  theme: 'light',
  font: 'clasico',
  chatFont: 14.5,
  scale: 1,
  presets: { light: 'paper', dark: 'mocha' },
  colors: { light: null, dark: null },
};

const MIN_CHAT_FONT = 12;
const MAX_CHAT_FONT = 20;
const MIN_SCALE = 0.8;
const MAX_SCALE = 1.3;

const HEX3 = /^#[0-9a-f]{3}$/i;
const HEX6 = /^#[0-9a-f]{6}$/i;

export function resolveThemeId(id) {
  if (THEME_IDS.includes(id)) return id;
  const scheme = PRESET_SCHEMES[id];
  return scheme || DEFAULTS.theme;
}

export function resolveFontId(id) {
  return FONT_IDS.includes(id) ? id : DEFAULTS.font;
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

/** Color editable (`#rgb`/`#rrggbb`) normalizado; cualquier otra cosa se descarta. */
export function normalizeBgColor(value) {
  if (typeof value !== 'string') return '';
  const raw = value.trim().toLowerCase();
  if (HEX3.test(raw)) return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`;
  return HEX6.test(raw) ? raw : '';
}

function normalizeColors(value) {
  if (!value || typeof value !== 'object') return null;
  const out = {};
  for (const key of COLOR_KEYS) {
    const hex = normalizeBgColor(value[key]);
    if (hex) out[key] = hex;
  }
  return Object.keys(out).length ? out : null;
}

function validPreset(id, scheme) {
  return PRESET_IDS.find((preset) => preset === id && PRESET_SCHEMES[preset] === scheme);
}

/** Normaliza la apariencia completa (incluye migración de ids y del fondo suelto). */
export function normalizeAppearanceValue(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const legacyPreset = validPreset(value.theme, PRESET_SCHEMES[value.theme]);

  const presets = { ...DEFAULTS.presets };
  for (const theme of THEME_IDS) {
    const id = value.presets?.[theme];
    if (validPreset(id, theme)) presets[theme] = id;
  }
  // Solo si el pedido viejo no traía ya un preset explícito para ese esquema.
  if (legacyPreset && !value.presets?.[PRESET_SCHEMES[legacyPreset]]) presets[PRESET_SCHEMES[legacyPreset]] = legacyPreset;

  const colors = {
    light: normalizeColors(value.colors?.light),
    dark: normalizeColors(value.colors?.dark),
  };
  // Compatibilidad: `bgLight`/`bgDark` era el fondo suelto de la versión anterior.
  for (const theme of THEME_IDS) {
    const legacyBg = normalizeBgColor(theme === 'light' ? value.bgLight : value.bgDark);
    if (!legacyBg) continue;
    colors[theme] = { ...(colors[theme] || {}), bg: colors[theme]?.bg || legacyBg };
  }

  return {
    theme: resolveThemeId(value.theme),
    font: resolveFontId(value.font),
    chatFont: clampChatFont(value.chatFont),
    scale: clampScale(value.scale),
    presets,
    colors,
  };
}

export const DEFAULT_APPEARANCE = normalizeAppearanceValue({});

/** Apariencia efectiva: defaults + lo guardado en app.json. */
export function resolveAppearance(app) {
  const saved = app?.appearance && typeof app.appearance === 'object' ? app.appearance : {};
  return normalizeAppearanceValue(saved);
}

/** Aplica un body de PUT sobre la apariencia actual. */
export function sanitizeAppearance(body, current = DEFAULT_APPEARANCE) {
  const base = current && typeof current === 'object' ? current : DEFAULT_APPEARANCE;
  const value = body && typeof body === 'object' ? body : {};
  const raw = { ...base, ...value };
  if (value.presets && typeof value.presets === 'object') {
    raw.presets = value.presets;
  } else if (PRESET_SCHEMES[value.theme]) {
    // Un body viejo manda `theme` con un id de preset: que la migración elija
    // ese preset en vez de pisarlo, sin perder el preset del otro esquema.
    raw.presets = { ...base.presets };
    delete raw.presets[PRESET_SCHEMES[value.theme]];
  } else {
    raw.presets = base.presets;
  }
  if (value.colors && typeof value.colors === 'object') {
    raw.colors = { ...base.colors };
    for (const theme of THEME_IDS) {
      if (theme in value.colors) raw.colors[theme] = value.colors[theme];
    }
  }
  return normalizeAppearanceValue(raw);
}
