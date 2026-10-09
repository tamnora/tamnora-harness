import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  setHome,
  homeDir,
  homePath,
  databaseFile,
  ensureApp,
  readApp,
  writeApp,
  migrateLegacyDb,
} from '../src/index.js';

const prevHome = process.env.TAMNORA_HOME;

afterEach(() => {
  setHome(null);
  if (prevHome === undefined) delete process.env.TAMNORA_HOME;
  else process.env.TAMNORA_HOME = prevHome;
});

test('homeDir honors TAMNORA_HOME and the setHome override', async () => {
  const fromEnv = await mkdtemp(path.join(tmpdir(), 'tamnora-home-'));
  process.env.TAMNORA_HOME = fromEnv;
  assert.equal(homeDir(), path.resolve(fromEnv));

  const override = await mkdtemp(path.join(tmpdir(), 'tamnora-home-'));
  setHome(override);
  assert.equal(homeDir(), path.resolve(override));
});

test('ensureApp creates app.json with a secret and roundtrips', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tamnora-home-'));
  setHome(dir);

  const app = ensureApp();
  assert.ok(app.authSecret);
  assert.equal(app.port, 4517);

  const raw = JSON.parse(await readFile(homePath('app.json'), 'utf8'));
  assert.equal(raw.authSecret, app.authSecret);

  raw.port = 4599;
  writeApp(raw);
  assert.equal(readApp().port, 4599);
});

test('readApp migra los proveedores retirados (tunnelmole/relay) a tailscale', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tamnora-home-'));
  setHome(dir);
  for (const provider of ['tunnelmole', 'relay']) {
    const app = ensureApp();
    app.tunnel = { ...app.tunnel, provider };
    writeApp(app);
    assert.equal(readApp().tunnel.provider, 'tailscale', provider);
  }
});

test('migrateLegacyDb copies the legacy project database to the global home', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'tamnora-home-'));
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-cwd-'));
  setHome(home);

  await mkdir(path.join(cwd, '.tamnora'), { recursive: true });
  await writeFile(path.join(cwd, '.tamnora', 'tamnora.db'), 'legacy-db');

  const target = migrateLegacyDb(cwd);
  assert.equal(target, databaseFile());
  assert.equal(await readFile(target, 'utf8'), 'legacy-db');
});
