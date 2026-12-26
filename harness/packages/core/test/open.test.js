import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openerFor } from '../src/open.js';

test('usa el abridor nativo de cada plataforma', () => {
  // En Windows `rundll32` evita el shell: una URL con & o ? no debe pasar por cmd.
  assert.deepEqual(openerFor('http://127.0.0.1:4517', 'win32'), [
    'rundll32.exe',
    ['url.dll,FileProtocolHandler', 'http://127.0.0.1:4517'],
  ]);
  assert.deepEqual(openerFor('http://127.0.0.1:4517', 'darwin'), ['open', ['http://127.0.0.1:4517']]);
  assert.deepEqual(openerFor('http://127.0.0.1:4517', 'linux'), ['xdg-open', ['http://127.0.0.1:4517']]);
  // En Android (Termux) el abridor es `termux-open-url`, no `xdg-open`.
  assert.deepEqual(openerFor('http://127.0.0.1:4517', 'android'), [
    'termux-open-url',
    ['http://127.0.0.1:4517'],
  ]);
});

test('mantiene la query string intacta', () => {
  const url = 'http://127.0.0.1:4517/?a=1&b=2';
  const [, args] = openerFor(url, 'linux');
  assert.deepEqual(args, [url]);
});