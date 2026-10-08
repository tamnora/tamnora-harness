import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions, fetchLatestVersion } from '../src/index.js';

test('compareVersions ordena semver (incluye prerelease)', () => {
  assert.equal(compareVersions('1.2.3', '1.2.3'), 0);
  assert.equal(compareVersions('1.2.4', '1.2.3'), 1);
  assert.equal(compareVersions('1.3.0', '1.2.9'), 1);
  assert.equal(compareVersions('2.0.0', '1.9.9'), 1);
  assert.equal(compareVersions('1.0.0', '1.0.0-beta'), 1);
  assert.equal(compareVersions('1.0.0-beta', '1.0.0'), -1);
  assert.equal(compareVersions('v0.9.4', '0.9.4'), 0);
  // Formato desconocido: no afirmamos que hay algo nuevo.
  assert.equal(compareVersions('base', '1.0.0'), 0);
});

test('fetchLatestVersion resuelve el tag desde el registro', async () => {
  const fetchImpl = async (url) => {
    assert.match(String(url), /registry\.npmjs\.org\/@danieltmn\/tamnora$/);
    return { ok: true, json: async () => ({ 'dist-tags': { latest: '9.9.9' } }) };
  };
  assert.equal(await fetchLatestVersion({ fetchImpl }), '9.9.9');
});

test('fetchLatestVersion falla claro con HTTP malo o sin version', async () => {
  await assert.rejects(
    fetchLatestVersion({ fetchImpl: async () => ({ ok: false, status: 500 }) }),
    /HTTP 500/
  );
  await assert.rejects(
    fetchLatestVersion({ fetchImpl: async () => ({ ok: true, json: async () => ({}) }) }),
    /version/
  );
});
