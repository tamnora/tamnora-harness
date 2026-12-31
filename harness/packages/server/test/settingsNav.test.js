import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SETTINGS_GROUPS, SETTINGS_SECTIONS, filterSettings, foldText, hasSettingsSection } from '../public/settingsNav.js';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

const ids = (list) => list.map((section) => section.id);

test('foldText ignora mayusculas y acentos', () => {
  assert.equal(foldText('  Límites  '), 'limites');
  assert.equal(foldText('Transcripción'), 'transcripcion');
  assert.equal(foldText(null), '');
});

test('sin consulta devuelve todas las secciones, en el orden de los grupos', () => {
  assert.deepEqual(ids(filterSettings('')), ids(SETTINGS_SECTIONS));
  assert.deepEqual(ids(filterSettings('   ')), ids(SETTINGS_SECTIONS));
  assert.equal(SETTINGS_SECTIONS.length, 10);
});

test('busca por nombre sin importar acentos ni mayusculas', () => {
  assert.deepEqual(ids(filterSettings('limites')), ['limites']);
  assert.deepEqual(ids(filterSettings('TRANSCRIPCIÓN')), ['transcripcion']);
  assert.deepEqual(ids(filterSettings('tele')), ['telegram']);
});

test('el nombre del grupo no tapa a la seccion: "voz" da Voz, no todo "Voz y canales"', () => {
  assert.deepEqual(ids(filterSettings('voz')), ['voz']);
  assert.deepEqual(ids(filterSettings('canales')), ['voz', 'transcripcion', 'telegram', 'email', 'whatsapp']);
});

test('busca por palabra clave y por grupo', () => {
  assert.ok(ids(filterSettings('tema')).includes('apariencia'));
  assert.ok(ids(filterSettings('dictado')).includes('transcripcion'));
  // Las tareas ya no son un panel de ajustes: tienen su propia vista.
  assert.deepEqual(ids(filterSettings('cron')), []);
  assert.deepEqual(ids(filterSettings('contexto')), ['perfil']);
});

test('todas las palabras de la consulta tienen que coincidir', () => {
  assert.deepEqual(ids(filterSettings('voz hablar')), ['voz']);
  assert.deepEqual(ids(filterSettings('voz zzzz')), []);
  assert.deepEqual(ids(filterSettings('nada que ver')), []);
});

test('las secciones del proyecto ya no viven en ajustes: se abren desde el panel derecho', () => {
  for (const id of ['memoria', 'basedatos', 'skills', 'agentes', 'mcp']) {
    assert.ok(!hasSettingsSection(id), `${id} no deberia estar en ajustes`);
  }
  assert.deepEqual(ids(filterSettings('esquema')), []);
  assert.deepEqual(ids(filterSettings('memoria')), []);
});

test('hasSettingsSection distingue ids reales', () => {
  assert.ok(hasSettingsSection('voz'));
  assert.ok(!hasSettingsSection('inexistente'));
});

test('los ids de las secciones no se repiten', () => {
  const all = ids(SETTINGS_SECTIONS);
  assert.equal(new Set(all).size, all.length);
});

test('index.html tiene un boton y un panel por cada seccion, y ninguno de mas', () => {
  const tabs = [...html.matchAll(/<button[^>]*class="ajustes-tab[^"]*"[^>]*data-panel="([a-z]+)"/g)].map((m) => m[1]);
  const panels = [...html.matchAll(/<div class="panel ajustes-panel[^"]*"[^>]*data-panel="([a-z]+)"/g)].map((m) => m[1]);
  const expected = ids(SETTINGS_SECTIONS).sort();
  assert.deepEqual([...tabs].sort(), expected, 'botones del menu de ajustes');
  assert.deepEqual([...panels].sort(), expected, 'paneles de ajustes');
});

test('el menu de index.html respeta los grupos y el nombre de cada seccion', () => {
  for (const group of SETTINGS_GROUPS) {
    const block = html.match(new RegExp(`<div class="ajustes-group" data-group="${group.id}"[^>]*>([\\s\\S]*?)\\n            </div>`));
    assert.ok(block, `falta el grupo ${group.id}`);
    assert.ok(block[1].includes(`>${group.label}</span>`), `titulo del grupo ${group.id}`);
    // Cada boton lleva su icono y la etiqueta en un `<span class="ajustes-tab-label">`.
    const inBlock = [...block[1].matchAll(/data-panel="([a-z]+)"[\s\S]*?<span class="ajustes-tab-label">([^<]+)<\/span>/g)].map(
      (m) => [m[1], m[2]]
    );
    assert.deepEqual(
      inBlock,
      group.sections.map((section) => [section.id, section.label]),
      `secciones del grupo ${group.id}`,
    );
  }
});

test('cada tab apunta a su panel por aria-controls y el panel a su tab', () => {
  for (const { id } of SETTINGS_SECTIONS) {
    assert.match(html, new RegExp(`id="ajustes-tab-${id}"[^>]*aria-controls="ajustes-panel-${id}"`), `tab ${id}`);
    assert.match(html, new RegExp(`id="ajustes-panel-${id}"[^>]*role="tabpanel"[^>]*aria-labelledby="ajustes-tab-${id}"`), `panel ${id}`);
  }
  const selected = html.match(/class="ajustes-tab[^"]*"[^>]*aria-selected="true"/g) ?? [];
  assert.equal(selected.length, 1, 'exactamente una tab seleccionada al cargar');
});
