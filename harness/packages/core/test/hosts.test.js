import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkHttpUrl, isBlockedAddress, isBlockedHost } from '../src/net/hosts.js';

test('isBlockedHost bloquea loopback, redes privadas y sufijos internos', () => {
  for (const host of [
    'localhost',
    'foo.localhost',
    'app.local',
    'intranet',
    'metadata.internal',
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.10',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
  ]) {
    assert.equal(isBlockedHost(host), true, `deberia bloquear ${host}`);
  }
  for (const host of ['example.com', 'api.openai.com', '8.8.8.8', '2606:4700:4700::1111']) {
    assert.equal(isBlockedHost(host), false, `no deberia bloquear ${host}`);
  }
});

test('isBlockedHost cubre IPv6-mapped y rangos IPv6 internos', () => {
  for (const host of ['[::1]', '::1', '[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '[fd00::1]', '[fe80::1]', '[::]']) {
    assert.equal(isBlockedHost(host), true, `deberia bloquear ${host}`);
  }
  assert.equal(isBlockedHost('[2001:db8::1]'), false);
});

test('isBlockedAddress valida el rango de una IP', () => {
  assert.equal(isBlockedAddress('127.0.0.1'), true);
  assert.equal(isBlockedAddress('::ffff:10.0.0.1'), true);
  assert.equal(isBlockedAddress('100.64.1.1'), true);
  assert.equal(isBlockedAddress('8.8.4.4'), false);
  assert.equal(isBlockedAddress('nope'), true);
});

test('checkHttpUrl valida protocolo y host', () => {
  assert.match(checkHttpUrl('').error, /falta "url"/);
  assert.match(checkHttpUrl('nope').error, /URL inválida/);
  assert.match(checkHttpUrl('ftp://example.com').error, /http\(s\)/);
  assert.match(checkHttpUrl('http://127.0.0.1:4517/').error, /host bloqueado/);
  assert.match(checkHttpUrl('http://[::ffff:127.0.0.1]/').error, /host bloqueado/);
  assert.equal(checkHttpUrl('https://example.com/x').url, 'https://example.com/x');
});
