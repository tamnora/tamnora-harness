import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openrouterProvider } from '../src/providers/openrouter.js';
import { selectVisibleModels } from '../src/providers/index.js';

// Catalogo con los casos que filtra el adapter: uno pago, dos gratis (por
// sufijo `:free` y por precio cero), un alias `~familia-latest` y un `:batch`.
const CATALOGA = {
  data: [
    { id: 'prov/paid-model', name: 'Prov: Paid Model', pricing: { prompt: '0.000002', completion: '0.00001' } },
    { id: 'prov/free-suffix:free', name: 'Prov: Free Suffix', pricing: { prompt: '0.000002', completion: '0.00001' } },
    { id: 'prov/zero-price', name: 'Prov: Zero Price', pricing: { prompt: '0', completion: '0' } },
    { id: '~prov/alias-latest', name: 'Prov: Alias', pricing: { prompt: '0', completion: '0' } },
    { id: 'prov/paid-model:batch', name: 'Prov: Paid Batch', pricing: { prompt: '0', completion: '0' } },
  ],
};

async function listarConFetchFalso() {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify(CATALOGA), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  try {
    return await openrouterProvider.listModels({ apiKey: 'k' });
  } finally {
    globalThis.fetch = original;
  }
}

test('openrouter.listModels expone el catalogo completo (pagos y gratis)', async () => {
  const models = await listarConFetchFalso();
  const ids = models.map((m) => m.id);
  assert.ok(ids.includes('prov/paid-model'), 'el modelo pago debe estar');
  assert.ok(ids.includes('prov/free-suffix:free'), 'el gratis por sufijo debe estar');
  assert.ok(ids.includes('prov/zero-price'), 'el gratis por precio cero debe estar');
  assert.equal(models.length, 3);
});

test('openrouter.listModels excluye alias ~ y variantes :batch', async () => {
  const models = await listarConFetchFalso();
  const ids = models.map((m) => m.id);
  assert.ok(!ids.some((id) => id.startsWith('~')), 'sin alias ~');
  assert.ok(!ids.some((id) => id.endsWith(':batch')), 'sin variantes :batch');
});

test('openrouter.listModels ordena los gratis primero', async () => {
  const models = await listarConFetchFalso();
  const primerPago = models.findIndex((m) => !m.free);
  const ultimoGratis = models.map((m) => m.free).lastIndexOf(true);
  assert.notEqual(primerPago, -1, 'debe haber al menos un pago');
  assert.ok(ultimoGratis < primerPago, 'todos los gratis antes que los pagos');
});

test('normalizeModel marca free y convierte pricing a USD por 1M', async () => {
  const models = await listarConFetchFalso();
  const paid = models.find((m) => m.id === 'prov/paid-model');
  const zero = models.find((m) => m.id === 'prov/zero-price');
  const suffix = models.find((m) => m.id === 'prov/free-suffix:free');

  assert.equal(paid.free, false);
  assert.equal(paid.pricing.prompt, 2);
  assert.equal(paid.pricing.completion, 10);

  assert.equal(zero.free, true);
  assert.equal(zero.pricing.prompt, 0);
  // gratis por sufijo, aunque el precio no sea cero
  assert.equal(suffix.free, true);
});

test('selectVisibleModels sin seleccion devuelve todo', () => {
  const models = [{ id: 'a' }, { id: 'b' }];
  assert.deepEqual(selectVisibleModels(models, []), models);
  assert.deepEqual(selectVisibleModels(models, null), models);
  assert.deepEqual(selectVisibleModels(models, undefined), models);
});

test('selectVisibleModels acota a los ids seleccionados', () => {
  const models = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.deepEqual(selectVisibleModels(models, ['a', 'c']).map((m) => m.id), ['a', 'c']);
  // ids desconocidos se ignoran; no rompen
  assert.deepEqual(selectVisibleModels(models, ['a', 'zzz']).map((m) => m.id), ['a']);
});

test('selectVisibleModels con catalogo vacio o no-array → []', () => {
  assert.deepEqual(selectVisibleModels([], ['a']), []);
  assert.deepEqual(selectVisibleModels(null, ['a']), []);
  assert.deepEqual(selectVisibleModels(undefined, ['a']), []);
});
