// Apariencia de la consola: temas (paletas), presets de tipografía y escala.
// Registro puro + helpers de aplicación. Los ids de tema/fuente deben coincidir
// con src/lib/appearance.js (validación del server).

export const THEMES = [
  { id: 'paper', label: 'Papel', scheme: 'light', metaColor: '#f5efe2' },
  { id: 'dark', label: 'Oscuro', scheme: 'dark', metaColor: '#101107' },
  { id: 'midnight', label: 'Medianoche', scheme: 'dark', metaColor: '#0b1220' },
  { id: 'nord', label: 'Nord', scheme: 'dark', metaColor: '#2e3440' },
  { id: 'dracula', label: 'Dracula', scheme: 'dark', metaColor: '#282a36' },
  { id: 'solarized', label: 'Solarized', scheme: 'light', metaColor: '#fdf6e3' },
  { id: 'solarized-dark', label: 'Solarized oscuro', scheme: 'dark', metaColor: '#002b36' },
  { id: 'bosque', label: 'Bosque', scheme: 'light', metaColor: '#f2f4ec' },
  { id: 'vino', label: 'Vino', scheme: 'light', metaColor: '#f7eeee' },
  { id: 'arena', label: 'Arena', scheme: 'light', metaColor: '#f6efdd' },
  { id: 'hielo', label: 'Hielo', scheme: 'light', metaColor: '#edf3f7' },
  { id: 'vercel', label: 'Vercel', scheme: 'dark', metaColor: '#000000' },
  { id: 'dark-plus', label: 'Dark+', scheme: 'dark', metaColor: '#1e1e1e' },
  { id: 'github', label: 'GitHub', scheme: 'light', metaColor: '#ffffff' },
  { id: 'github-dark', label: 'GitHub oscuro', scheme: 'dark', metaColor: '#0d1117' },
  { id: 'mocha', label: 'Mocha', scheme: 'dark', metaColor: '#211912' },
  { id: 'ebano', label: 'Ébano', scheme: 'dark', metaColor: '#14191f' },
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
  {
    id: 'plex',
    label: 'IBM Plex · Sans / Serif / Mono',
    sans: '"IBM Plex Sans", system-ui, "Segoe UI", Arial, sans-serif',
    serif: '"IBM Plex Serif", Georgia, "Times New Roman", serif',
    mono: '"IBM Plex Mono", ui-monospace, Consolas, monospace',
    google: 'family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600;700&family=IBM+Plex+Serif:wght@400;600',
  },
  {
    id: 'inter',
    label: 'Inter · Inter / Newsreader / JetBrains Mono',
    sans: 'Inter, system-ui, "Segoe UI", Arial, sans-serif',
    serif: 'Newsreader, Georgia, "Times New Roman", serif',
    mono: '"JetBrains Mono", ui-monospace, Consolas, monospace',
    google: 'family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&family=Newsreader:wght@400;600',
  },
  {
    id: 'jetbrains',
    label: 'JetBrains Mono · código',
    sans: '"JetBrains Mono", ui-monospace, "Cascadia Code", Consolas, monospace',
    serif: 'Georgia, "Times New Roman", serif',
    mono: '"JetBrains Mono", ui-monospace, "Cascadia Code", Consolas, monospace',
    google: 'family=JetBrains+Mono:wght@400;500;700',
  },
  {
    id: 'fira',
    label: 'Fira Code · código',
    sans: '"Fira Code", ui-monospace, "Cascadia Code", Consolas, monospace',
    serif: 'Georgia, "Times New Roman", serif',
    mono: '"Fira Code", ui-monospace, "Cascadia Code", Consolas, monospace',
    google: 'family=Fira+Code:wght@400;500;600;700',
  },
  {
    id: 'source',
    label: 'Source Code Pro · código',
    sans: '"Source Code Pro", ui-monospace, "Cascadia Code", Consolas, monospace',
    serif: 'Georgia, "Times New Roman", serif',
    mono: '"Source Code Pro", ui-monospace, "Cascadia Code", Consolas, monospace',
    google: 'family=Source+Code+Pro:wght@400;500;600;700',
  },
];

export const DEFAULTS = { theme: 'paper', font: 'clasico', chatFont: 14.5, scale: 1 };

const MIN_CHAT_FONT = 12;
const MAX_CHAT_FONT = 20;
const MIN_SCALE = 0.8;
const MAX_SCALE = 1.3;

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
  const legacy = id === 'light' ? 'paper' : id;
  return THEMES.some((t) => t.id === legacy) ? legacy : DEFAULTS.theme;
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

/** Guarda la apariencia resuelta en localStorage (con la tipografía ya resuelta). */
export function writeLocalAppearance(raw) {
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
    })
  );
  lsSet(THEME_KEY, a.theme);
}

/** Aplica tema, tipografía, tamaño de chat y escala al documento. */
export function applyAppearance(raw, { persist = true } = {}) {
  const a = normalizeAppearance(raw);
  const theme = THEMES.find((t) => t.id === a.theme) ?? THEMES[0];
  const font = FONT_PRESETS.find((f) => f.id === a.font) ?? FONT_PRESETS[0];
  const root = document.documentElement;

  root.dataset.theme = theme.id;
  root.dataset.scheme = theme.scheme;
  loadFontPreset(font);
  root.style.setProperty('--sans', font.sans);
  root.style.setProperty('--serif', font.serif);
  root.style.setProperty('--mono', font.mono);
  root.style.setProperty('--font', 'var(--sans)');
  root.style.setProperty('--chat-font', `${a.chatFont}px`);
  root.style.zoom = String(a.scale);

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme.metaColor);

  if (persist) writeLocalAppearance(a);
  return a;
}
