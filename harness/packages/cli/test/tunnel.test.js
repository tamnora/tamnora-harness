import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTunnelmoleUrls } from '../src/lib/tunnel.js';
import { qrTerminal } from '../src/lib/qr.js';

test('parseTunnelmoleUrls extracts the https URL', () => {
  const out = parseTunnelmoleUrls('Listening at https://abc-123.tunnelmole.net (forwarding to 4517)');
  assert.equal(out.https, 'https://abc-123.tunnelmole.net');
  assert.equal(out.http, '');
});

test('parseTunnelmoleUrls ignores unrelated output', () => {
  assert.deepEqual(parseTunnelmoleUrls('starting tunnelmole...'), { https: '', http: '' });
});

test('qrTerminal renders a block matrix for a URL', () => {
  const art = qrTerminal('https://abc-123.tunnelmole.net', 1);
  assert.ok(art.length > 0);
  assert.match(art, /[\u2580\u2584\u2588]/);
});
