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
  deriveCustomVars,
  contrastRatio,
  backgroundHint,
  normalizeAppearance,
} from '../public/appearance.js';
import { contrastChecks, resolveTheme as resolveCssTheme } from './themeCss.js';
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

function paletteBase(themeId) {
  const vars = resolveCssTheme(themeId);
  const base = {};
  for (const [name, value] of Object.entries(vars)) {
    const color = parseCssColor(value);
    if (color) base[name] = color;
  }
  return { vars, base };
}

test('deriveCustomVars recolorea la paleta sin romper los pisos de contraste', () => {
  const casos = [
    ['paper', '#e6e0f4'],
    ['github', '#101820'],
    ['mocha', '#151c28'],
    ['dark', '#f2f2f2'],
  ];
  for (const [theme, bg] of casos) {
    const { vars, base } = paletteBase(theme);
    const derived = deriveCustomVars(base, bg);
    assert.ok(derived, `${theme}: sin variables derivadas`);
    const merged = { ...vars, ...derived };
    const fallas = contrastChecks(merged)
      .filter((check) => check.ratio < check.min)
      .map((check) => `${check.name} ${check.ratio.toFixed(2)} < ${check.min}`);
    assert.deepEqual(fallas, [], `${theme} con fondo ${bg}: ${fallas.join(' | ')}`);
    assert.equal(derived['--bg'], bg);
    assert.equal(derived['--page-bg'], bg);
  }
});

test('deriveCustomVars conserva el alpha del vidrio y el salto de luminosidad', () => {
  const { base } = paletteBase('paper');
  const vars = deriveCustomVars(base, '#DFE8FF');
  assert.equal(parseCssColor(vars['--panel']).a, base['--panel'].a, 'el panel sigue translúcido');
  assert.equal(parseCssColor(vars['--rail']).a, base['--rail'].a, 'la barra mantiene su alpha');
  assert.match(vars['--theirs'], /^rgb\(/, 'las superficies opacas no llevan alpha');

  const customL = rgbToHsl(parseCssColor('#dfe8ff')).l;
  assert.ok(rgbToHsl(parseCssColor(vars['--panel'])).l > customL, 'el panel queda sobre el fondo');
  assert.ok(rgbToHsl(parseCssColor(vars['--theirs'])).l < customL, 'los bloques quedan bajo el fondo');
  assert.equal(deriveCustomVars(base, 'nope'), null);
  assert.equal(deriveCustomVars({}, '#ffffff'), null);
});

test('el texto y los acentos toman el tono del fondo; los estados no cambian', () => {
  const { base } = paletteBase('mocha');
  const derived = deriveCustomVars(base, '#151c28');
  const target = rgbToHsl(parseCssColor('#151c28')).h;
  for (const name of ['--text', '--accent', '--accent-soft', '--tok-string']) {
    const hue = rgbToHsl(parseCssColor(derived[name])).h;
    const diff = Math.min(Math.abs(hue - target), 1 - Math.abs(hue - target));
    assert.ok(diff < 0.03, `${name} quedó en ${hue.toFixed(3)}, esperaba ~${target.toFixed(3)}`);
  }
  assert.deepEqual(parseCssColor(derived['--danger']), base['--danger'], 'danger conserva su tono');
  assert.equal(parseCssColor(derived['--accent-soft']).a, base['--accent-soft'].a, 'el tinte conserva su alpha');
});

test('un fondo sin tono no fuerza los acentos hacia otro color', () => {
  const { base } = paletteBase('mocha');
  const derived = deriveCustomVars(base, '#808080');
  const before = rgbToHsl(base['--accent']).h;
  const after = rgbToHsl(parseCssColor(derived['--accent'])).h;
  assert.ok(Math.abs(before - after) < 0.02, `el acento se movió de ${before} a ${after}`);
});

test('contrastRatio coincide con la cuenta WCAG', () => {
  const white = { r: 255, g: 255, b: 255, a: 1 };
  const black = { r: 0, g: 0, b: 0, a: 1 };
  assert.equal(Math.round(contrastRatio(white, black)), 21);
  assert.equal(contrastRatio(black, black), 1);
});

test('backgroundHint avisa cuando el fondo invierte la paleta o queda a mitad de tono', () => {
  assert.match(backgroundHint('light', '#101107'), /se va a oscurecer/);
  assert.match(backgroundHint('dark', '#f5efe2'), /se va a aclarar/);
  assert.equal(backgroundHint('light', '#f5efe2'), '');
  assert.equal(backgroundHint('dark', '#101107'), '');
  assert.match(backgroundHint('light', '#808080'), /mitad de tono/);
  assert.equal(backgroundHint('light', ''), '');
});
