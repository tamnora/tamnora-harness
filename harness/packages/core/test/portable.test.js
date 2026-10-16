import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  setHome,
  databasePath,
  Store,
  ensureApp,
  readApp,
  writeApp,
  exportConfig,
  importConfig,
  MASKED,
} from '../src/index.js';

const prevHome = process.env.TAMNORA_HOME;
const prevDb = process.env.TAMNORA_DB;

afterEach(() => {
  setHome(null);
  if (prevHome === undefined) delete process.env.TAMNORA_HOME;
  else process.env.TAMNORA_HOME = prevHome;
  if (prevDb === undefined) delete process.env.TAMNORA_DB;
  else process.env.TAMNORA_DB = prevDb;
});

async function freshHome() {
  const dir = await mkdtemp(path.join(tmpdir(), 'tamnora-portable-'));
  setHome(dir);
  process.env.TAMNORA_DB = path.join(dir, 'tamnora.db');
  return dir;
}

test('exportConfig enmascara los secretos y respeta las referencias env:', async () => {
  await freshHome();
  ensureApp();
  const app = readApp();
  app.user = { name: 'daniel', password: { algo: 'scrypt', salt: 'x', hash: 'y' } };
  app.telegram = { token: '123:abc', allowedChatIds: ['7'] };
  writeApp(app);

  const store = new Store(databasePath());
  store.saveProvider({ id: 'deepseek', apiKey: 'sk-real', baseUrl: 'https://deepseek', enabled: true });
  store.saveProvider({ id: 'env', apiKey: 'env:OPENAI_API_KEY' });
  store.setSetting('activeProvider', 'deepseek');
  store.setSetting('telegram:chat:7', 'sess-1');
  const data = exportConfig({ store, now: 0 });
  store.close();

  assert.equal(data.kind, 'tamnora-config');
  assert.equal(data.version, 1);
  assert.equal(data.secrets, false);
  assert.equal(data.app.authSecret, MASKED);
  assert.equal(data.app.user, MASKED);
  assert.equal(data.app.telegram.token, MASKED);
  assert.deepEqual(data.app.telegram.allowedChatIds, ['7']);
  assert.equal(data.providers.find((p) => p.id === 'deepseek').apiKey, MASKED);
  assert.equal(data.providers.find((p) => p.id === 'env').apiKey, 'env:OPENAI_API_KEY');
  assert.equal(data.settings.activeProvider, 'deepseek');
  assert.equal('telegram:chat:7' in data.settings, false);
});

test('exportConfig con withSecrets incluye las claves reales', async () => {
  await freshHome();
  ensureApp();
  const app = readApp();
  app.authSecret = 'super-secret';
  writeApp(app);

  const store = new Store(databasePath());
  store.saveProvider({ id: 'deepseek', apiKey: 'sk-real' });
  const data = exportConfig({ store, withSecrets: true });
  store.close();

  assert.equal(data.secrets, true);
  assert.equal(data.app.authSecret, 'super-secret');
  assert.equal(data.providers[0].apiKey, 'sk-real');
});

test('importConfig aplica proveedores y ajustes y conserva los secretos enmascarados', async () => {
  await freshHome();
  ensureApp();
  const current = readApp();
  current.authSecret = 'keep-me';
  writeApp(current);

  const store = new Store(databasePath());
  store.saveProvider({ id: 'deepseek', apiKey: 'old-key' });
  store.close();

  const payload = {
    kind: 'tamnora-config',
    version: 1,
    app: { port: 4599, authSecret: MASKED, user: MASKED, profile: { name: 'Daniel' } },
    providers: [
      { id: 'deepseek', baseUrl: 'https://api.deepseek.com', apiKey: MASKED, models: ['chat'], enabled: true },
      { id: 'groq', baseUrl: 'https://groq', apiKey: 'gsk-new', enabled: true },
    ],
    settings: { activeProvider: 'groq', strictScope: true, 'telegram:chat:7': 'ignored' },
  };

  const store2 = new Store(databasePath());
  const summary = importConfig(store2, payload);
  const deepseek = store2.getProvider('deepseek');
  const groq = store2.getProvider('groq');
  const strict = store2.getSetting('strictScope');
  store2.close();

  assert.equal(summary.providers, 2);
  assert.equal(summary.settings, 2);
  assert.equal(readApp().port, 4599);
  assert.equal(readApp().authSecret, 'keep-me');
  assert.equal(readApp().profile.name, 'Daniel');
  assert.equal(deepseek.apiKey, 'old-key');
  assert.equal(deepseek.baseUrl, 'https://api.deepseek.com');
  assert.equal(groq.apiKey, 'gsk-new');
  assert.equal(strict, true);
});

test('importConfig avisa cuando una clave enmascarada no tiene existente y no escribe con dryRun', async () => {
  await freshHome();
  const store = new Store(databasePath());
  const payload = {
    kind: 'tamnora-config',
    version: 1,
    providers: [{ id: 'nuevo', apiKey: MASKED }],
    settings: { activeModel: 'x' },
  };

  const dry = importConfig(store, payload, { dryRun: true });
  assert.deepEqual(dry.missingKeys, ['nuevo']);
  assert.equal(store.getProvider('nuevo'), null);
  assert.equal(store.getSetting('activeModel'), null);

  const real = importConfig(store, payload);
  assert.deepEqual(real.missingKeys, ['nuevo']);
  assert.ok(store.getProvider('nuevo'));
  assert.equal(store.getSetting('activeModel'), 'x');
  store.close();
});

test('importConfig rechaza archivos que no son un export de Tamnora', async () => {
  await freshHome();
  const store = new Store(databasePath());
  assert.throws(() => importConfig(store, { hello: 'world' }), /no parece un export/i);
  assert.throws(() => importConfig(store, { kind: 'tamnora-config', version: 99 }), /no soportada/i);
  store.close();
});
