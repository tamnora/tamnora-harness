import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchModel, filterModels, pickVisible, capabilityTags, applyView } from '../public/modelsQuery.js';

const CATALOG = [
  { id: 'z-ai/glm-5.3', label: 'Z.ai: GLM 5.3' },
  { id: 'z-ai/glm-5.3-flash', label: 'Z.ai: GLM 5.3 Flash' },
  { id: 'deepseek/deepseek-v4.1-flash-1017', label: 'DeepSeek: DeepSeek V4.1 Flash 1017' },
  { id: 'anthropic/claude-haiku-5.5', label: 'Anthropic: Claude Haiku 5.5' },
];

test('matchModel: la consulta vacía coincide con todo', () => {
  for (const model of CATALOG) {
    assert.equal(matchModel('', model), true);
    assert.equal(matchModel('   ', model), true);
    assert.equal(matchModel(undefined, model), true);
  }
});

test('matchModel: busca por id y por label, sin distinguir mayúsculas', () => {
  assert.equal(matchModel('glm', CATALOG[0]), true);
  assert.equal(matchModel('GLM', CATALOG[0]), true);
  assert.equal(matchModel('z.ai', CATALOG[0]), true);
  assert.equal(matchModel('deepseek v4', CATALOG[2]), true);
  assert.equal(matchModel('haiku', CATALOG[3]), true);
});

test('matchModel: todos los términos deben aparecer (AND)', () => {
  assert.equal(matchModel('glm 5.3 flash', CATALOG[1]), true);
  assert.equal(matchModel('glm flash', CATALOG[1]), true);
  // "flash" no está en el label del glm-5.3 base
  assert.equal(matchModel('glm flash', CATALOG[0]), false);
});

test('matchModel: sin coincidencia devuelve false', () => {
  assert.equal(matchModel('gpt', CATALOG[0]), false);
  assert.equal(matchModel('no-existe', CATALOG[2]), false);
});

test('matchModel: tolera modelos sin id ni label', () => {
  assert.equal(matchModel('', {}), true);
  assert.equal(matchModel('algo', {}), false);
  assert.equal(matchModel('algo', null), false);
});

test('filterModels: filtra el catálogo por consulta', () => {
  assert.equal(filterModels('glm', CATALOG).length, 2);
  assert.equal(filterModels('flash', CATALOG).length, 2);
  assert.equal(filterModels('deepseek', CATALOG).length, 1);
  assert.equal(filterModels('', CATALOG).length, 4);
});

test('filterModels: no-array o ausente → []', () => {
  assert.deepEqual(filterModels('x', null), []);
  assert.deepEqual(filterModels('x', undefined), []);
  assert.deepEqual(filterModels('x', 'no soy una lista'), []);
});

test('pickVisible: sin seleccion devuelve el catalogo entero', () => {
  assert.deepEqual(pickVisible(CATALOG, []), CATALOG);
  assert.deepEqual(pickVisible(CATALOG, null), CATALOG);
  assert.deepEqual(pickVisible(CATALOG, undefined), CATALOG);
});

test('pickVisible: acota a los ids seleccionados, en orden del catalogo', () => {
  const ids = pickVisible(CATALOG, ['anthropic/claude-haiku-5.5', 'z-ai/glm-5.3']).map((m) => m.id);
  assert.deepEqual(ids, ['z-ai/glm-5.3', 'anthropic/claude-haiku-5.5']);
  // ids que ya no estan en el catalogo se ignoran sin romper
  assert.deepEqual(pickVisible(CATALOG, ['z-ai/glm-5.3', 'no/existe']).map((m) => m.id), ['z-ai/glm-5.3']);
});

test('pickVisible: catalogo vacio o no-array → []', () => {
  assert.deepEqual(pickVisible([], ['a']), []);
  assert.deepEqual(pickVisible(null, ['a']), []);
  assert.deepEqual(pickVisible(undefined, ['a']), []);
});

test('capabilityTags y la busqueda por capacidades', () => {
  const model = { id: 'x', label: 'X', capabilities: { vision: true, image: true, tools: true } };
  assert.deepEqual(capabilityTags(model.capabilities), ['visión', 'imagen', 'tools']);
  assert.deepEqual(capabilityTags(undefined), []);
  assert.equal(matchModel('imagen', model), true);
  assert.equal(matchModel('visión', model), true);
  assert.equal(matchModel('video', model), false);
  assert.equal(matchModel('imagen vision', model), true);
});

test('applyView: todos, gratis y seleccionados', () => {
  const models = [
    { id: 'a', free: true },
    { id: 'b', free: false },
    { id: 'c', free: true },
  ];
  assert.deepEqual(applyView('all', models, ['b']).map((m) => m.id), ['a', 'b', 'c']);
  assert.deepEqual(applyView('free', models, []).map((m) => m.id), ['a', 'c']);
  assert.deepEqual(applyView('selected', models, ['b', 'c']).map((m) => m.id), ['b', 'c']);
  assert.deepEqual(applyView('selected', models, new Set(['a'])).map((m) => m.id), ['a']);
  assert.deepEqual(applyView('selected', models, []), []);
  assert.deepEqual(applyView('all', null), []);
});
