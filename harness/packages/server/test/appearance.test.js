import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRESETS,
  THEMES,
  DEFAULTS,
  resolveTheme,
  presetFor,
  nextTheme,
  nextPreset,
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
import {
  resolveThemeId,
  resolveFontId,
  normalizeBgColor,
  resolveAppearance,
  sanitizeAppearance,
  DEFAULT_APPEARANCE,
} from '../src/lib/appearance.js';
import { contrastChecks, resolveTheme as resolveCssTheme } from './themeCss.js';

test('los registros de tema, preset y fuente son consistentes', () => {
  const presetIds = PRESETS.map((preset) => preset.id);
  assert.equal(new Set(presetIds).size, presetIds.length, 'ids de preset únicos');
  for (const preset of PRESETS) {
    assert.ok(['light', 'dark'].includes(preset.scheme), `scheme válido en ${preset.id}`);
    assert.match(preset.metaColor, /^#[0-9a-f]{6}$/i, `metaColor de ${preset.id}`);
    for (const key of ['bg', 'text', 'accent']) {
      assert.equal(normalizeBg(preset.colors[key]), preset.colors[key], `${preset.id}: color ${key} inválido`);
    }
  }
  const themeIds = THEMES.map((theme) => theme.id);
  assert.deepEqual(themeIds, ['light', 'dark']);
  for (const theme of THEMES) {
    const preset = PRESETS.find((item) => item.id === theme.preset);
    assert.ok(preset && preset.scheme === theme.scheme, `el tema ${theme.id} no tiene preset de su esquema`);
  }
});

test('resolveTheme entiende los temas nuevos y los ids de preset viejos', () => {
  assert.equal(resolveTheme('light'), 'light');
  assert.equal(resolveTheme('dark'), 'dark');
  assert.equal(resolveTheme('paper'), 'light');
  assert.equal(resolveTheme('github'), 'light');
  assert.equal(resolveTheme('mocha'), 'dark');
  assert.equal(resolveTheme('no-existe'), DEFAULTS.theme);
});

test('nextTheme rota entre los dos temas y nextPreset entre los presets', () => {
  assert.equal(nextTheme('light'), 'dark');
  assert.equal(nextTheme('dark'), 'light');
  assert.equal(nextTheme('paper'), 'dark');
  assert.equal(nextPreset('paper'), 'github');
  assert.equal(nextPreset('mocha'), 'paper');
  assert.equal(nextPreset('inventado'), 'paper');
});

test('presetFor usa el preset elegido y cae al default del esquema', () => {
  assert.equal(presetFor({ theme: 'light', presets: { light: 'paper', dark: 'mocha' } }).id, 'paper');
  assert.equal(presetFor({ theme: 'dark', presets: { light: 'paper', dark: 'mocha' } }).id, 'mocha');
  assert.equal(presetFor({ theme: 'light', presets: { light: 'github', dark: 'mocha' } }).id, 'github');
  // Un preset del esquema equivocado no se acepta.
  assert.equal(presetFor({ theme: 'dark', presets: { light: 'paper', dark: 'github' } }).id, 'mocha');
});

test('normalizeAppearance migra ids viejos y el fondo suelto', () => {
  const base = normalizeAppearance({});
  assert.equal(base.theme, 'light');
  assert.deepEqual(base.presets, { light: 'paper', dark: 'mocha' });
  assert.deepEqual(base.colors, { light: null, dark: null });

  const legacy = normalizeAppearance({ theme: 'mocha', bgLight: '#DFE8FF' });
  assert.equal(legacy.theme, 'dark');
  assert.equal(legacy.presets.dark, 'mocha');
  assert.deepEqual(legacy.colors.light, { bg: '#dfe8ff' });

  const github = normalizeAppearance({ theme: 'github', bgLight: '#abc' });
  assert.equal(github.theme, 'light');
  assert.equal(github.presets.light, 'github');
  assert.deepEqual(github.colors.light, { bg: '#aabbcc' });

  const own = normalizeAppearance({ theme: 'dark', colors: { dark: { text: '#fff' } } });
  assert.deepEqual(own.colors.dark, { text: '#ffffff' });
  assert.equal(own.colors.light, null);

  const partial = normalizeAppearance({ colors: { light: { bg: 'nope', accent: '#123' }, dark: {} } });
  assert.deepEqual(partial.colors, { light: { accent: '#112233' }, dark: null });

  const invalid = normalizeAppearance({ theme: 'nope', presets: { light: 'mocha', dark: 'paper' } });
  assert.equal(invalid.theme, 'light');
  assert.deepEqual(invalid.presets, { light: 'paper', dark: 'mocha' });
});

test('normalizeAppearance acota tamaños y respeta los colores nuevos', () => {
  const a = normalizeAppearance({ theme: 'mocha', chatFont: 99, scale: 5 });
  assert.equal(a.theme, 'dark');
  assert.equal(a.chatFont, 20);
  assert.equal(a.scale, 1.3);
  const b = normalizeAppearance({ theme: 'nope', chatFont: 1, scale: 0.1 });
  assert.equal(b.theme, 'light');
  assert.equal(b.chatFont, 12);
  assert.equal(b.scale, 0.8);
  assert.equal(clampChatFont(14.3), 14.5);
  assert.equal(clampScale(undefined), 1);
});

test('la validacion del server coincide con la del cliente', () => {
  assert.deepEqual(PRESETS.map((p) => p.id).sort(), ['paper', 'github', 'dark', 'mocha'].sort());
  assert.equal(resolveThemeId('light'), 'light');
  assert.equal(resolveThemeId('mocha'), 'dark');
  assert.equal(resolveThemeId('bogus'), 'light');
  assert.equal(resolveFontId('sistema'), 'sistema');
  assert.equal(resolveFontId('bogus'), 'clasico');
});

test('resolveAppearance y sanitizeAppearance normalizan app.json', () => {
  assert.deepEqual(resolveAppearance({}), DEFAULT_APPEARANCE);
  const saved = resolveAppearance({
    appearance: {
      theme: 'github',
      font: 'sistema',
      chatFont: 18,
      scale: 1.1,
      bgLight: '#DFE8FF',
      colors: { dark: { accent: '#3fa7ff' } },
    },
  });
  assert.deepEqual(saved, {
    theme: 'light',
    font: 'sistema',
    chatFont: 18,
    scale: 1.1,
    presets: { light: 'github', dark: 'mocha' },
    colors: { light: { bg: '#dfe8ff' }, dark: { accent: '#3fa7ff' } },
  });
  const merged = sanitizeAppearance({ theme: 'mocha' }, saved);
  assert.deepEqual(merged, { ...saved, theme: 'dark', presets: { ...saved.presets, dark: 'mocha' } });
  const clamped = sanitizeAppearance({ theme: 'x', font: 'y', chatFont: -5, scale: 9 });
  assert.deepEqual(clamped, { ...DEFAULT_APPEARANCE, chatFont: 12, scale: 1.3 });
  const cleared = sanitizeAppearance({ colors: { light: null } }, saved);
  assert.equal(cleared.colors.light, null);
  assert.deepEqual(cleared.colors.dark, { accent: '#3fa7ff' });
});

test('los colores editables se normalizan igual en cliente y servidor', () => {
  for (const normalize of [normalizeBg, normalizeBgColor]) {
    assert.equal(normalize('#abc'), '#aabbcc');
    assert.equal(normalize('#A1B2C3'), '#a1b2c3');
    assert.equal(normalize(' #123456 '), '#123456');
    for (const bad of ['', null, undefined, 'rojo', '#12', '#12345', '#1234567', 'rgb(1,2,3)']) {
      assert.equal(normalize(bad), '', `rechaza ${String(bad)}`);
    }
  }
});

test('parseCssColor entiende lo que devuelve getComputedStyle', () => {
  assert.deepEqual(parseCssColor('#f5efe2'), { r: 245, g: 239, b: 226, a: 1 });
  assert.deepEqual(parseCssColor('rgba(247, 242, 230, 0.73)'), { r: 247, g: 242, b: 230, a: 0.73 });
  assert.deepEqual(parseCssColor('rgb(1 2 3 / 0.5)'), { r: 1, g: 2, b: 3, a: 0.5 });
  assert.equal(parseCssColor('var(--bg)'), null);
  assert.equal(parseCssColor('transparent'), null);
});

function paletteBase(presetId) {
  const vars = resolveCssTheme(presetId);
  const base = {};
  for (const [name, value] of Object.entries(vars)) {
    const color = parseCssColor(value);
    if (color) base[name] = color;
  }
  return { vars, base };
}

test('deriveCustomVars recolorea cualquier combinación sin romper los pisos de contraste', () => {
  const casos = [
    ['paper', {}],
    ['paper', { bg: '#e6e0f4' }],
    ['paper', { text: '#2a2438', accent: '#5b4bdb' }],
    ['github', { bg: '#101820' }],
    ['mocha', { bg: '#151c28', text: '#e8eefc', accent: '#6bb0ff' }],
    ['mocha', { accent: '#3fa7ff' }],
    ['dark', { bg: '#f2f2f2', accent: '#ffd400' }],
  ];
  for (const [preset, colors] of casos) {
    const { vars, base } = paletteBase(preset);
    const derived = deriveCustomVars(base, colors);
    assert.ok(derived, `${preset}: sin variables derivadas`);
    const merged = { ...vars, ...derived };
    const fallas = contrastChecks(merged)
      .filter((check) => check.ratio < check.min)
      .map((check) => `${check.name} ${check.ratio.toFixed(2)} < ${check.min}`);
    assert.deepEqual(fallas, [], `${preset} con ${JSON.stringify(colors)}: ${fallas.join(' | ')}`);
    if (colors.bg) assert.equal(derived['--bg'], colors.bg);
    else assert.equal(derived['--bg'], vars['--bg'].toLowerCase());
  }
});

test('deriveCustomVars conserva el alpha del vidrio y el salto de luminosidad', () => {
  const { base } = paletteBase('paper');
  const vars = deriveCustomVars(base, { bg: '#DFE8FF' });
  assert.equal(parseCssColor(vars['--panel']).a, base['--panel'].a, 'el panel sigue translúcido');
  assert.equal(parseCssColor(vars['--rail']).a, base['--rail'].a, 'la barra mantiene su alpha');
  assert.match(vars['--theirs'], /^rgb\(/, 'las superficies opacas no llevan alpha');
  const customL = rgbToHsl(parseCssColor('#dfe8ff')).l;
  assert.ok(rgbToHsl(parseCssColor(vars['--panel'])).l > customL, 'el panel queda sobre el fondo');
  assert.ok(rgbToHsl(parseCssColor(vars['--theirs'])).l < customL, 'los bloques quedan bajo el fondo');
  assert.equal(deriveCustomVars(base, { bg: 'nope' }), null);
  assert.equal(deriveCustomVars({}, {}), null);
});

test('el texto y el acento elegidos mandan; la sintaxis los acompaña', () => {
  const { base } = paletteBase('paper');
  const vars = deriveCustomVars(base, { bg: '#f3eefc', text: '#2a2438', accent: '#5b4bdb' });
  const accent = rgbToHsl(parseCssColor('#5b4bdb'));
  const text = rgbToHsl(parseCssColor('#2a2438'));
  assert.ok(Math.abs(hueDelta(rgbToHsl(parseCssColor(vars['--accent'])).h, accent.h)) < 0.02);
  assert.ok(Math.abs(hueDelta(rgbToHsl(parseCssColor(vars['--text'])).h, text.h)) < 0.02);
  // Los tokens rotan con el acento: misma diferencia de tono que entre acentos.
  const baseAccent = rgbToHsl(base['--accent']);
  const delta = hueDelta(accent.h, baseAccent.h);
  for (const name of ['--tok-string', '--tok-keyword']) {
    const esperado = (rgbToHsl(base[name]).h + delta + 1) % 1;
    const obtenido = rgbToHsl(parseCssColor(vars[name])).h;
    assert.ok(Math.abs(hueDelta(obtenido, esperado)) < 0.02, `${name} no siguió al acento`);
  }
  assert.equal(parseCssColor(vars['--accent-soft']).a, base['--accent-soft'].a);
});

test('los estados conservan su tono cuando el fondo no se lo quita', () => {
  const { base } = paletteBase('mocha');
  const vars = deriveCustomVars(base, { bg: '#1b2028' });
  assert.deepEqual(parseCssColor(vars['--danger']), base['--danger']);
  assert.deepEqual(parseCssColor(vars['--ok']), base['--ok']);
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

function hueDelta(a, b) {
  let delta = a - b;
  if (delta > 0.5) delta -= 1;
  if (delta < -0.5) delta += 1;
  return delta;
}
