import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  parseTunnelmoleUrls,
  parseTailscaleStatus,
  startTunnel,
  startTunnelmole,
  stopTailscaleServe,
  tailscalePreviewUrl,
} from '../src/lib/tunnel.js';
import { qrTerminal } from '../src/lib/qr.js';

function fakeChild(exitCode = 0) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.pid = 0;
  child.killed = false;
  setImmediate(() => child.emit('exit', exitCode));
  return child;
}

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

test('startTunnel con provider none no abre nada', async () => {
  const tun = await startTunnel(4517, 'none', { preview: true });
  assert.equal(tun.provider, 'none');
  assert.equal(tun.url, '');
});

test('stopTailscaleServe apaga solo el handler 443 y lanza tailscale sin shell', async () => {
  const calls = [];
  const spawnImpl = (cmd, args, options) => {
    calls.push({ cmd, args, options });
    return fakeChild();
  };
  await stopTailscaleServe({ spawnImpl });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, 'tailscale');
  assert.deepEqual(calls[0].args, ['serve', '--https=443', 'off']);
  assert.equal(calls[0].options.shell, undefined);
});

test(
  'startTunnelmole con shell manda un unico comando (Node no concatena args)',
  { skip: process.platform !== 'win32' },
  async () => {
    const calls = [];
    const spawnImpl = (cmd, args, options) => {
      calls.push({ cmd, args, options });
      return fakeChild(1);
    };
    await assert.rejects(() => startTunnelmole(4517, { spawnImpl }), /termino/);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].cmd, 'npx --yes tunnelmole 4517');
    assert.deepEqual(calls[0].args, []);
    assert.equal(calls[0].options.shell, true);
  }
);

test('tailscalePreviewUrl usa el 8443 y omite el 443', () => {
  assert.equal(tailscalePreviewUrl('pc.tailnet.ts.net'), 'https://pc.tailnet.ts.net:8443');
  assert.equal(tailscalePreviewUrl('pc.tailnet.ts.net', 9000), 'https://pc.tailnet.ts.net:9000');
  assert.equal(tailscalePreviewUrl('pc.tailnet.ts.net', 443), 'https://pc.tailnet.ts.net');
});

test('qrTerminal renders a block matrix for a URL', () => {
  const art = qrTerminal('https://abc-123.tunnelmole.net', 1);
  assert.ok(art.length > 0);
  assert.match(art, /[\u2580\u2584\u2588]/);
});
