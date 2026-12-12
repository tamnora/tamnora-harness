// Apariencia de la consola (app.json -> appearance): tema, tipografía y tamaño.
// Los ids deben coincidir con public/appearance.js; acá solo se valida y acota.

export const THEME_IDS = ['paper', 'github', 'dark', 'mocha'];

export const FONT_IDS = ['clasico', 'sistema'];

export const DEFAULT_APPEARANCE = {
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

export function resolveThemeId(id) {
  return THEME_IDS.includes(id) ? id : DEFAULT_APPEARANCE.theme;
}

export function resolveFontId(id) {
  return FONT_IDS.includes(id) ? id : DEFAULT_APPEARANCE.font;
}

export function clampChatFont(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_APPEARANCE.chatFont;
  return Math.min(MAX_CHAT_FONT, Math.max(MIN_CHAT_FONT, Math.round(n * 2) / 2));
}

export function clampScale(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_APPEARANCE.scale;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(n * 100) / 100));
}

/** Fondo propio (`#rgb`/`#rrggbb`) normalizado; cualquier otra cosa es "sin fondo". */
export function normalizeBgColor(value) {
  if (typeof value !== 'string') return '';
  const raw = value.trim().toLowerCase();
  if (HEX3.test(raw)) return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`;
  return HEX6.test(raw) ? raw : '';
}

/** Apariencia efectiva: defaults + lo guardado en app.json. */
export function resolveAppearance(app) {
  const saved = app?.appearance && typeof app.appearance === 'object' ? app.appearance : {};
  return {
    theme: resolveThemeId(saved.theme),
    font: resolveFontId(saved.font),
    chatFont: clampChatFont(saved.chatFont),
    scale: clampScale(saved.scale),
    bgLight: normalizeBgColor(saved.bgLight),
    bgDark: normalizeBgColor(saved.bgDark),
  };
}

/** Aplica un body de PUT sobre la apariencia actual. */
export function sanitizeAppearance(body, current = DEFAULT_APPEARANCE) {
  const value = body && typeof body === 'object' ? body : {};
  const next = { ...current };
  if ('theme' in value) next.theme = resolveThemeId(value.theme);
  if ('font' in value) next.font = resolveFontId(value.font);
  if ('chatFont' in value) next.chatFont = clampChatFont(value.chatFont);
  if ('scale' in value) next.scale = clampScale(value.scale);
  if ('bgLight' in value) next.bgLight = normalizeBgColor(value.bgLight);
  if ('bgDark' in value) next.bgDark = normalizeBgColor(value.bgDark);
  return next;
}
