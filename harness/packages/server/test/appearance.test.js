import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  THEMES,
  FONT_PRESETS,
  DEFAULTS,
  resolveTheme,
  resolveFont,
  nextTheme,
  clampChatFont,
  clampScale,
  normalizeAppearance,
} from '../public/appearance.js';
import {
  resolveThemeId,
  resolveFontId,
  resolveAppearance,
  sanitizeAppearance,
  DEFAULT_APPEARANCE,
} from '../src/lib/appearance.js';

test('los registros de tema y fuente son consistentes', () => {
  const themeIds = THEMES.map((t) => t.id);
  assert.equal(new Set(themeIds).size, themeIds.length, 'ids de tema únicos');
  for (const theme of THEMES) {
    assert.ok(['light', 'dark'].includes(theme.scheme), `scheme válido en ${theme.id}`);
    assert.match(theme.metaColor, /^#[0-9a-f]{6}$/i, `metaColor de ${theme.id}`);
  }
  const fontIds = FONT_PRESETS.map((f) => f.id);
  assert.equal(new Set(fontIds).size, fontIds.length, 'ids de fuente únicos');
  assert.ok(fontIds.includes('sistema'));
  const sistema = FONT_PRESETS.find((f) => f.id === 'sistema');
  assert.equal(sistema.google, null, 'sistema no usa webfont');
});

test('resolveTheme mapea legacy light -> paper y cae al default', () => {
  assert.equal(resolveTheme('light'), 'paper');
  assert.equal(resolveTheme('nord'), 'nord');
  assert.equal(resolveTheme('no-existe'), DEFAULTS.theme);
  assert.equal(resolveFont('plex'), 'plex');
  assert.equal(resolveFont('no-existe'), DEFAULTS.font);
});

test('nextTheme recorre todos los temas y vuelve al inicio', () => {
  let id = THEMES[0].id;
  const seen = new Set([id]);
  for (let i = 1; i < THEMES.length; i += 1) {
    id = nextTheme(id);
    seen.add(id);
  }
  assert.equal(seen.size, THEMES.length);
  assert.equal(nextTheme(id), THEMES[0].id);
});

test('normalizeAppearance acota tamaños y resuelve ids', () => {
  const a = normalizeAppearance({ theme: 'dracula', font: 'inter', chatFont: 99, scale: 5 });
  assert.equal(a.theme, 'dracula');
  assert.equal(a.font, 'inter');
  assert.equal(a.chatFont, 20);
  assert.equal(a.scale, 1.3);
  const b = normalizeAppearance({ theme: 'nope', chatFont: 1, scale: 0.1 });
  assert.equal(b.theme, 'paper');
  assert.equal(b.chatFont, 12);
  assert.equal(b.scale, 0.8);
  assert.equal(clampChatFont(14.3), 14.5);
  assert.equal(clampScale(undefined), 1);
});

test('la validacion del server coincide con el registro del cliente', () => {
  assert.deepEqual(
    THEMES.map((t) => t.id).sort(),
    [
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
    ].sort()
  );
  assert.equal(resolveThemeId('solarized-dark'), 'solarized-dark');
  assert.equal(resolveThemeId('vercel'), 'vercel');
  assert.equal(resolveThemeId('github-dark'), 'github-dark');
  assert.equal(resolveThemeId('light'), 'paper');
  assert.equal(resolveThemeId('bogus'), 'paper');
  assert.equal(resolveFontId('sistema'), 'sistema');
  assert.equal(resolveFontId('jetbrains'), 'jetbrains');
  assert.equal(resolveFontId('bogus'), 'clasico');
});

test('resolveAppearance y sanitizeAppearance normalizan app.json', () => {
  assert.deepEqual(resolveAppearance({}), DEFAULT_APPEARANCE);
  const saved = resolveAppearance({ appearance: { theme: 'nord', font: 'plex', chatFont: 18, scale: 1.1 } });
  assert.deepEqual(saved, { theme: 'nord', font: 'plex', chatFont: 18, scale: 1.1 });
  const merged = sanitizeAppearance({ theme: 'vino' }, saved);
  assert.deepEqual(merged, { theme: 'vino', font: 'plex', chatFont: 18, scale: 1.1 });
  const clamped = sanitizeAppearance({ theme: 'x', font: 'y', chatFont: -5, scale: 9 });
  assert.deepEqual(clamped, { theme: 'paper', font: 'clasico', chatFont: 12, scale: 1.3 });
});
