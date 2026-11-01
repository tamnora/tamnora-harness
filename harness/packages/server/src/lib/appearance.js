// Apariencia de la consola (app.json -> appearance): tema, tipografía y tamaño.
// Los ids deben coincidir con public/appearance.js; acá solo se valida y acota.

export const THEME_IDS = [
  'paper',
  'dark',
  'midnight',
  'nord',
  'dracula',
  'solarized',
  'solarized-dark',
  'bosque',
  'vino',
  'arena',
  'hielo',
  'vercel',
  'dark-plus',
  'github',
  'github-dark',
  'mocha',
  'ebano',
];

export const FONT_IDS = ['clasico', 'sistema', 'plex', 'inter', 'jetbrains', 'fira', 'source'];

export const DEFAULT_APPEARANCE = { theme: 'paper', font: 'clasico', chatFont: 14.5, scale: 1 };

const MIN_CHAT_FONT = 12;
const MAX_CHAT_FONT = 20;
const MIN_SCALE = 0.8;
const MAX_SCALE = 1.3;

export function resolveThemeId(id) {
  const legacy = id === 'light' ? 'paper' : id;
  return THEME_IDS.includes(legacy) ? legacy : DEFAULT_APPEARANCE.theme;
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

/** Apariencia efectiva: defaults + lo guardado en app.json. */
export function resolveAppearance(app) {
  const saved = app?.appearance && typeof app.appearance === 'object' ? app.appearance : {};
  return {
    theme: resolveThemeId(saved.theme),
    font: resolveFontId(saved.font),
    chatFont: clampChatFont(saved.chatFont),
    scale: clampScale(saved.scale),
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
  return next;
}
