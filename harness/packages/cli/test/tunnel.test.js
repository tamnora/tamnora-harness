import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  parseServeStatus,
  parseTailscaleStatus,
  startTunnel,
  stopTailscalePreview,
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

test('startTunnel rechaza los proveedores publicos retirados', async () => {
  for (const provider of ['relay', 'tunnelmole', 'tmole']) {
    await assert.rejects(() => startTunnel(4517, provider), /no soportado/, provider);
  }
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

test('tailscalePreviewUrl usa el 8443 y omite el 443', () => {
  assert.equal(tailscalePreviewUrl('pc.tailnet.ts.net'), 'https://pc.tailnet.ts.net:8443');
  assert.equal(tailscalePreviewUrl('pc.tailnet.ts.net', 9000), 'https://pc.tailnet.ts.net:9000');
  assert.equal(tailscalePreviewUrl('pc.tailnet.ts.net', 443), 'https://pc.tailnet.ts.net');
});

test('parseServeStatus lee los handlers HTTPS con su backend', () => {
  const handlers = parseServeStatus(
    JSON.stringify({
      TCP: { 443: { HTTPS: true }, 8443: { HTTPS: true } },
      Web: {
        'pc.tailnet.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:4517' } } },
        'pc.tailnet.ts.net:8443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:5173' } } },
        'pc.tailnet.ts.net:10000': { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } },
      },
    })
  );
  assert.equal(handlers.length, 3);
  const preview = handlers.find((h) => h.httpsPort === 8443);
  assert.equal(preview.backendPort, 5173);
  assert.equal(preview.host, 'pc.tailnet.ts.net');
  assert.equal(handlers.find((h) => h.httpsPort === 443).backendPort, 4517);
});

test('parseServeStatus tolera un estado vacio o sin Web', () => {
  assert.deepEqual(parseServeStatus(JSON.stringify({})), []);
  assert.deepEqual(parseServeStatus('{"Web":null}'), []);
  assert.deepEqual(parseServeStatus('{"Web":{"x.ts.net:8443":{}}}'), []);
});

test('stopTailscalePreview apaga solo el handler https indicado', async () => {
  const calls = [];
  const spawnImpl = (cmd, args) => {
    calls.push({ cmd, args });
    return fakeChild();
  };
  await stopTailscalePreview(10000, { spawnImpl });
  assert.deepEqual(calls[0].args, ['serve', '--https=10000', 'off']);
});

test('qrTerminal renders a block matrix for a URL', () => {
  const art = qrTerminal('https://pc.tailnet.ts.net', 1);
  assert.ok(art.length > 0);
  assert.match(art, /[\u2580\u2584\u2588]/);
});
