import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTunnelmoleUrls, parseTailscaleStatus, startTunnel } from '../src/lib/tunnel.js';
import { qrTerminal } from '../src/lib/qr.js';

test('parseTunnelmoleUrls extracts the https URL', () => {
  const out = parseTunnelmoleUrls('Listening at https://abc-123.tunnelmole.net (forwarding to 4517)');
  assert.equal(out.https, 'https://abc-123.tunnelmole.net');
  assert.equal(out.http, '');
});

test('parseTunnelmoleUrls ignores unrelated output', () => {
  assert.deepEqual(parseTunnelmoleUrls('starting tunnelmole...'), { https: '', http: '' });
});

test('parseTailscaleStatus lee el DNSName del nodo y su IPv4', () => {
  const out = parseTailscaleStatus(
    JSON.stringify({ Self: { DNSName: 'pc.tailnet.ts.net.', TailscaleIPs: ['100.64.0.5', 'fd7a:115c:a1e0::5'] } })
  );
  assert.equal(out.dnsName, 'pc.tailnet.ts.net');
  assert.equal(out.ipv4, '100.64.0.5');
  assert.ok(out.connected);
});

test('parseTailscaleStatus marca desconectado sin DNSName', () => {
  const out = parseTailscaleStatus(JSON.stringify({ Self: { TailscaleIPs: [] } }));
  assert.equal(out.connected, false);
  assert.equal(out.dnsName, '');
});

test('startTunnel rechaza el proveedor retirado (relay)', async () => {
  await assert.rejects(() => startTunnel(4517, 'relay'), /no soportado/);
});

test('qrTerminal renders a block matrix for a URL', () => {
  const art = qrTerminal('https://abc-123.tunnelmole.net', 1);
  assert.ok(art.length > 0);
  assert.match(art, /[\u2580\u2584\u2588]/);
});
