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
  normalizeBg,
  parseCssColor,
  rgbToHsl,
  deriveSurfaceVars,
  backgroundHint,
  normalizeAppearance,
} from '../public/appearance.js';
import {
  resolveThemeId,
  resolveFontId,
  normalizeBgColor,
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

test('resolveTheme cae al default y resolveFont tambien', () => {
  assert.equal(resolveTheme('github'), 'github');
  assert.equal(resolveTheme('no-existe'), DEFAULTS.theme);
  assert.equal(resolveFont('sistema'), 'sistema');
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
  const a = normalizeAppearance({ theme: 'mocha', font: 'sistema', chatFont: 99, scale: 5 });
  assert.equal(a.theme, 'mocha');
  assert.equal(a.font, 'sistema');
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
  assert.deepEqual(THEMES.map((t) => t.id).sort(), ['paper', 'github', 'dark', 'mocha'].sort());
  assert.equal(resolveThemeId('mocha'), 'mocha');
  assert.equal(resolveThemeId('bogus'), 'paper');
  assert.equal(resolveFontId('sistema'), 'sistema');
  assert.equal(resolveFontId('bogus'), 'clasico');
});

test('resolveAppearance y sanitizeAppearance normalizan app.json', () => {
  assert.deepEqual(resolveAppearance({}), DEFAULT_APPEARANCE);
  const saved = resolveAppearance({
    appearance: { theme: 'github', font: 'sistema', chatFont: 18, scale: 1.1, bgLight: '#DFE8FF', bgDark: '#101820' },
  });
  assert.deepEqual(saved, {
    theme: 'github',
    font: 'sistema',
    chatFont: 18,
    scale: 1.1,
    bgLight: '#dfe8ff',
    bgDark: '#101820',
  });
  const merged = sanitizeAppearance({ theme: 'mocha' }, saved);
  assert.deepEqual(merged, { ...saved, theme: 'mocha' });
  const clamped = sanitizeAppearance({ theme: 'x', font: 'y', chatFont: -5, scale: 9 });
  assert.deepEqual(clamped, { ...DEFAULT_APPEARANCE, chatFont: 12, scale: 1.3 });
});

test('los colores de fondo se normalizan igual en cliente y servidor', () => {
  for (const normalize of [normalizeBg, normalizeBgColor]) {
    assert.equal(normalize('#abc'), '#aabbcc');
    assert.equal(normalize('#A1B2C3'), '#a1b2c3');
    assert.equal(normalize(' #123456 '), '#123456');
    for (const bad of ['', null, undefined, 'rojo', '#12', '#12345', '#1234567', 'rgb(1,2,3)']) {
      assert.equal(normalize(bad), '', `rechaza ${String(bad)}`);
    }
  }
  assert.equal(normalizeBg(123), '');
  assert.equal(normalizeBgColor({ a: 1 }), '');
  assert.equal(normalizeAppearance({ bgLight: '#ff00ff' }).bgLight, '#ff00ff');
  assert.equal(normalizeAppearance({ bgDark: 'nope' }).bgDark, '');
});

test('parseCssColor entiende lo que devuelve getComputedStyle', () => {
  assert.deepEqual(parseCssColor('#f5efe2'), { r: 245, g: 239, b: 226, a: 1 });
  assert.deepEqual(parseCssColor('rgba(247, 242, 230, 0.73)'), { r: 247, g: 242, b: 230, a: 0.73 });
  assert.deepEqual(parseCssColor('rgb(1 2 3 / 0.5)'), { r: 1, g: 2, b: 3, a: 0.5 });
  assert.equal(parseCssColor('var(--bg)'), null);
  assert.equal(parseCssColor('transparent'), null);
});

test('deriveSurfaceVars conserva el alpha y el salto de luminosidad del tema', () => {
  const base = {
    '--bg': { r: 245, g: 239, b: 226, a: 1 },
    '--panel': { r: 247, g: 242, b: 230, a: 0.73 },
    '--rail': { r: 235, g: 228, b: 212, a: 0.72 },
    '--theirs': { r: 235, g: 228, b: 212, a: 1 },
    '--solid': { r: 247, g: 242, b: 230, a: 1 },
  };
  const vars = deriveSurfaceVars(base, '#DFE8FF');
  assert.equal(vars['--bg'], '#dfe8ff');
  assert.equal(vars['--page-bg'], '#dfe8ff');
  assert.equal(parseCssColor(vars['--panel']).a, 0.73, 'el panel sigue translúcido');
  assert.equal(parseCssColor(vars['--rail']).a, 0.72, 'la barra mantiene su alpha');
  assert.match(vars['--theirs'], /^rgb\(/, 'las superficies opacas no llevan alpha');

  const customL = rgbToHsl(parseCssColor('#dfe8ff')).l;
  assert.ok(rgbToHsl(parseCssColor(vars['--panel'])).l > customL, 'el panel queda sobre el fondo');
  assert.ok(rgbToHsl(parseCssColor(vars['--theirs'])).l < customL, 'los bloques quedan bajo el fondo');
  // El tono sale del color elegido, no del tema anterior.
  const panel = rgbToHsl(parseCssColor(vars['--panel']));
  assert.ok(panel.h > 0.5 && panel.h < 0.7, `tono azul esperado, fue ${panel.h}`);
  assert.equal(deriveSurfaceVars(base, 'nope'), null);
  assert.equal(deriveSurfaceVars({}, '#ffffff'), null);
});

test('backgroundHint avisa cuando el fondo no acompaña al esquema', () => {
  assert.match(backgroundHint('light', '#101107'), /oscuro para un tema claro/);
  assert.match(backgroundHint('dark', '#f5efe2'), /claro para un tema oscuro/);
  assert.equal(backgroundHint('light', '#f5efe2'), '');
  assert.equal(backgroundHint('dark', '#101107'), '');
  assert.equal(backgroundHint('light', ''), '');
});
