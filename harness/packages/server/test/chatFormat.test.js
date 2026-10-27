import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ADVISOR_KINDS,
  advisorMeta,
  basename,
  formatDuration,
  isFailedToolText,
  isReadOnlyTool,
  parseToolArgs,
  previewText,
  screenshotName,
  shortText,
  toolSummary,
  userImages,
  userText,
} from '../public/chatFormat.js';

test('shortText normaliza espacios y corta con punto', () => {
  assert.equal(shortText('  hola   mundo  '), 'hola mundo');
  assert.equal(shortText('x'.repeat(10), 5), 'xxxx…');
  assert.equal(shortText(null), '');
});

test('isReadOnlyTool distingue las tools de lectura, tambien las MCP', () => {
  assert.ok(isReadOnlyTool('read'));
  assert.ok(isReadOnlyTool('grep'));
  assert.ok(!isReadOnlyTool('write'));
  assert.ok(!isReadOnlyTool('bash'));
  assert.ok(isReadOnlyTool('mcp__postgres__query'));
  assert.ok(isReadOnlyTool('mcp__fs__list_files'));
  assert.ok(!isReadOnlyTool('mcp__fs__write_file'));
  assert.ok(!isReadOnlyTool(undefined));
});

test('toolSummary resume cada tool en una linea corta', () => {
  assert.equal(toolSummary('read', { path: 'src/a.js', offset: 10, limit: 5 }), 'src/a.js:10-14');
  assert.equal(toolSummary('read', { path: 'src/a.js', offset: 10 }), 'src/a.js:10+');
  assert.equal(toolSummary('read', {}), '.');
  assert.equal(toolSummary('write', { path: 'a.txt', content: 'x' }), 'a.txt');
  assert.equal(toolSummary('bash', { command: 'npm test\notra linea' }), 'npm test');
  assert.equal(toolSummary('grep', { pattern: 'foo', path: 'src' }), '"foo" en src');
  assert.equal(toolSummary('git_diff', { staged: true, path: 'a.js' }), 'staged a.js');
  assert.equal(toolSummary('git_log', { limit: 5 }), '5 commits');
  assert.equal(toolSummary('desconocida', {}), '');
});

test('parseToolArgs acepta objeto, JSON y basura', () => {
  assert.deepEqual(parseToolArgs({ function: { arguments: '{"a":1}' } }), { a: 1 });
  assert.deepEqual(parseToolArgs({ arguments: { a: 2 } }), { a: 2 });
  assert.deepEqual(parseToolArgs({ arguments: 'no es json' }), {});
  assert.deepEqual(parseToolArgs(null), {});
});

test('isFailedToolText detecta errores y permisos denegados', () => {
  assert.ok(isFailedToolText('Error: se rompio'));
  assert.ok(isFailedToolText('Permiso denegado por el usuario'));
  assert.ok(!isFailedToolText('listo, sin errores'));
  assert.ok(!isFailedToolText(undefined));
});

test('screenshotName sale del meta o del texto del resultado', () => {
  assert.equal(screenshotName({ meta: { screenshot: { name: 'a.png' } } }, ''), 'a.png');
  assert.equal(screenshotName({}, 'guardado en capturas/abc-123.png'), 'abc-123.png');
  assert.equal(screenshotName({}, 'sin captura'), null);
});

test('previewText trunca por lineas y por caracteres', () => {
  const largo = Array.from({ length: 50 }, (_, i) => `linea ${i}`).join('\n');
  const { preview, truncated } = previewText(largo, 5, 100);
  assert.equal(preview.split('\n').length, 5);
  assert.ok(truncated);
  assert.deepEqual(previewText('hola'), { preview: 'hola', truncated: false });
  // Un objeto se serializa con formato.
  assert.match(previewText({ a: 1 }).preview, /"a": 1/);
});

test('userText y userImages separan las partes del mensaje multimodal', () => {
  assert.equal(userText('plano'), 'plano');
  assert.equal(
    userText([
      { type: 'text', text: 'hola' },
      { type: 'text', text: 'mundo' },
      { type: 'image_url', image_url: { url: 'data:x' } },
    ]),
    'hola\nmundo',
  );
  assert.equal(userText(null), '');
  assert.deepEqual(
    userImages([
      { type: 'image_url', image_url: { url: 'data:x' } },
      { type: 'text', text: 'y' },
      { type: 'image_url', image_url: {} },
    ]),
    ['data:x'],
  );
  assert.deepEqual(userImages('plano'), []);
});

test('advisorMeta cae al default con un tipo desconocido', () => {
  assert.equal(advisorMeta('code'), ADVISOR_KINDS.code);
  assert.equal(advisorMeta('nope').label, 'Asesor');
  assert.ok(ADVISOR_KINDS.summary);
});

test('basename corta el ultimo segmento y los separadores finales', () => {
  assert.equal(basename('a/b/c'), 'c');
  assert.equal(basename('a\\b\\c\\'), 'c');
  // Solo separadores: no hay segmento que devolver.
  assert.equal(basename('/'), '');
  assert.equal(basename(null), '');
});

test('formatDuration da ms cortos y segundos con decimal', () => {
  assert.equal(formatDuration(0), '');
  assert.equal(formatDuration(undefined), '');
  assert.equal(formatDuration(300), '300ms');
  assert.equal(formatDuration(1200), '1.2s');
});
