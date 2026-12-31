import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  attachmentNote,
  basename,
  channelLabel,
  composerCompact,
  docKind,
  formatDuration,
  humanBytes,
  imageRef,
  imageSrc,
  isFailedToolText,
  isReadOnlyTool,
  mdImageOpts,
  messageTime,
  messageTimeTitle,
  parseToolArgs,
  previewText,
  shortText,
  toolSummary,
  userImages,
  userText,
  withAttachmentNote,
} from '../public/chatFormat.js';

test('shortText normaliza espacios y corta con punto', () => {
  assert.equal(shortText('  hola   mundo  '), 'hola mundo');
  assert.equal(shortText('x'.repeat(10), 5), 'xxxx…');
  assert.equal(shortText(null), '');
});

test('isReadOnlyTool distingue las tools de lectura, tambien las MCP', () => {
  assert.ok(isReadOnlyTool('read'));
  assert.ok(isReadOnlyTool('read_document'));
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
  assert.equal(toolSummary('read_document', { path: 'docs/ventas.xlsx' }), 'docs/ventas.xlsx');
  assert.equal(toolSummary('write', { path: 'a.txt', content: 'x' }), 'a.txt');
  assert.equal(toolSummary('bash', { command: 'npm test\notra linea' }), 'npm test');
  assert.equal(toolSummary('grep', { pattern: 'foo', path: 'src' }), '"foo" en src');
  assert.equal(toolSummary('git_diff', { staged: true, path: 'a.js' }), 'staged a.js');
  assert.equal(toolSummary('git_log', { limit: 5 }), '5 commits');
  assert.equal(toolSummary('show_chart', { type: 'pie', labels: ['a', 'b'], title: 'Ventas' }), 'Ventas · torta · 2 datos');
  assert.equal(toolSummary('generate_image', { prompt: 'un gato astronauta' }), 'un gato astronauta');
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

test('imageRef sale del meta (captura o imagen generada) o del texto del resultado', () => {
  assert.deepEqual(imageRef({ meta: { screenshot: { name: 'a.png' } } }, ''), { name: 'a.png' });
  assert.deepEqual(imageRef({ meta: { image: { name: 'gen-1-abc.jpg' } } }, ''), { name: 'gen-1-abc.jpg' });
  assert.deepEqual(imageRef({ meta: { screenshot: { name: 'a.png', path: 'shots/a.png' } } }, ''), {
    path: 'shots/a.png',
  });
  assert.deepEqual(imageRef({}, 'guardado en capturas/abc-123.png'), { name: 'abc-123.png' });
  assert.deepEqual(imageRef({}, 'Imagen generada → capturas/gen-9-x.webp (10 KB)'), { name: 'gen-9-x.webp' });
  // Screenshot guardado en el workspace: la ruta va despues de la flecha.
  assert.deepEqual(imageRef({}, 'Captura de https://x → captura-desktop.png (1280x720, 392 KB)'), {
    path: 'captura-desktop.png',
  });
  assert.equal(imageRef({}, 'sin captura'), null);
});

test('imageSrc resuelve a la casa o al workspace segun la referencia', () => {
  assert.equal(imageSrc({ name: 'a.png' }, '/w'), '/api/screenshots/a.png');
  assert.equal(
    imageSrc({ path: 'shots/a.png' }, 'C:/work'),
    `/api/files/raw?${new URLSearchParams({ root: 'C:/work', path: 'shots/a.png' })}`
  );
  assert.equal(imageSrc(null, '/w'), null);
});

test('mdImageOpts arma rawBase con el cwd y un prefijo opcional', () => {
  assert.deepEqual(mdImageOpts(''), { rawBase: '', imagePrefix: '' });
  const opts = mdImageOpts('C:/work', 'docs');
  assert.equal(opts.rawBase, `/api/files/raw?root=${encodeURIComponent('C:/work')}&path=`);
  assert.equal(opts.imagePrefix, 'docs');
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

test('channelLabel nombra el origen y calla la consola', () => {
  assert.equal(channelLabel('telegram'), 'telegram');
  assert.equal(channelLabel('cli'), 'terminal');
  assert.equal(channelLabel('scheduler'), 'tarea programada');
  // La consola es el default: no se marca nada.
  assert.equal(channelLabel('console'), '');
  assert.equal(channelLabel(null), '');
  assert.equal(channelLabel(undefined), '');
  assert.equal(channelLabel(''), '');
  // Un canal desconocido se muestra tal cual (no se inventa una etiqueta).
  assert.equal(channelLabel('whatsapp'), 'whatsapp');
});

test('composerCompact: la eleccion de la persona manda sobre el despliegue automatico', () => {
  // Sin eleccion (`null`): decide lo que hay que mostrar (turno, cola, adjuntos).
  assert.equal(composerCompact(null, false), true, 'en reposo queda colapsado');
  assert.equal(composerCompact(null, true), false, 'con algo que mostrar se abre solo');
  assert.equal(composerCompact(undefined, true), false);
  // Con eleccion explicita el automatico no la pisa: antes ganaba el automatico, y
  // con el agente trabajando el boton de 3 puntos no podia colapsar el composer.
  assert.equal(composerCompact(false, true), true, 'se puede cerrar mientras el turno corre');
  assert.equal(composerCompact(true, false), false, 'y abrir en reposo');
});

test('docKind y humanBytes describen el adjunto que no es imagen', () => {
  assert.equal(docKind('informe.pdf'), 'pdf');
  assert.equal(docKind('Planilla.XLSX'), 'xlsx');
  assert.equal(docKind('sin-extension'), 'archivo');
  assert.equal(docKind('carpeta/'), 'carpeta');
  assert.equal(docKind(''), 'archivo');

  assert.equal(humanBytes(940), '940 B');
  assert.equal(humanBytes(240 * 1024), '240 KB');
  assert.equal(humanBytes(1024), '1.0 KB');
  assert.equal(humanBytes(3.1 * 1024 * 1024), '3.1 MB');
  assert.equal(humanBytes(null), '0 B');
});

test('attachmentNote nombra los archivos del workspace y como leerlos', () => {
  assert.equal(attachmentNote([]), '', 'sin adjuntos no ensucia el mensaje');
  assert.equal(attachmentNote([{}]), '');

  const uno = attachmentNote([{ path: 'adjuntos/informe.pdf', kind: 'pdf' }]);
  assert.match(uno, /Adjunté este archivo al workspace:/);
  assert.match(uno, /- adjuntos\/informe\.pdf \(pdf\)/);
  assert.match(uno, /read_document/, 'el pdf/docx/xlsx se lee con read_document');

  const dos = attachmentNote([
    { path: 'adjuntos/a.pdf', kind: 'pdf' },
    { path: 'adjuntos/b.zip', kind: 'zip' },
  ]);
  assert.match(dos, /Adjunté estos archivos al workspace:/);
  assert.match(dos, /- adjuntos\/a\.pdf \(pdf\)/);
  assert.match(dos, /- adjuntos\/b\.zip \(zip\)/);
  assert.match(dos, /read_document/);

  // Lo que no es documento de oficina no promete read_document.
  const zip = attachmentNote([{ path: 'adjuntos/b.zip', kind: 'zip' }]);
  assert.match(zip, /read/);
  assert.doesNotMatch(zip, /read_document/);

  // El texto del mensaje queda con el aviso al final; sin adjuntos no cambia.
  assert.equal(withAttachmentNote('mirá esto', []), 'mirá esto');
  assert.equal(withAttachmentNote('', [{ path: 'adjuntos/a.pdf', kind: 'pdf' }]).startsWith('Adjunté este archivo'), true);
  assert.match(withAttachmentNote('mirá esto', [{ path: 'adjuntos/a.pdf', kind: 'pdf' }]), /^mirá esto\n\nAdjunté/);
});

test('messageTime arma la fecha y la hora del mensaje (24 h)', () => {
  // Se arma con la hora local para que la prueba no dependa del uso horario.
  const cuando = new Date(2026, 11, 31, 15, 29, 7).getTime();
  assert.equal(messageTime(cuando), '31/12 15:29', 'dd/mm y hora en 24 h, sin «p. m.»');
  assert.equal(messageTime(new Date(2026, 0, 5, 9, 4).getTime()), '05/01 09:04', 'siempre con dos digitos');

  // El `title` trae el año y los segundos.
  assert.match(messageTimeTitle(cuando), /31\/12\/2026/);
  assert.match(messageTimeTitle(cuando), /15:29:07/);

  // Sin fecha (o con basura) el mensaje queda sin sello.
  assert.equal(messageTime(0), '');
  assert.equal(messageTime(null), '');
  assert.equal(messageTime('mañana'), '');
  assert.equal(messageTime(undefined), '');
  assert.equal(messageTimeTitle(null), '');
});

