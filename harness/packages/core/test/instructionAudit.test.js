import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditInstructions } from '../src/index.js';

const DOC = [
  '# Proyecto',
  '',
  'intro corta',
  '',
  '## Build',
  '```bash',
  '## esto es un comentario, no un titulo',
  'pnpm test',
  '```',
  '',
  '## Consola',
  'texto largo de la consola',
  '',
  '### Detalle',
  'subseccion',
  '',
  '## Build',
  'repetida',
].join('\n');

test('auditInstructions parte por el titulo mas superficial y mide cada seccion', () => {
  const audit = auditInstructions(DOC, { file: 'AGENTS.md' });
  assert.equal(audit.file, 'AGENTS.md');
  assert.equal(audit.fences, 1);
  assert.equal(audit.links, 0);
  assert.equal(audit.tokens, Math.ceil(DOC.length / 4));
  assert.equal(audit.bytes, Buffer.byteLength(DOC, 'utf8'));

  // (entrada) + Build + Consola + Build
  assert.deepEqual(
    audit.sections.map((section) => section.heading),
    ['(entrada)', 'Build', 'Consola', 'Build']
  );
  const [intro, build, console] = audit.sections;
  assert.equal(intro.level, 0);
  assert.equal(intro.startLine, 1);
  assert.equal(intro.endLine, 4);
  assert.equal(build.startLine, 5);
  assert.equal(console.startLine, 11);
  assert.equal(console.endLine, 16);
  assert.ok(build.bytes > 0 && build.tokens > 0);
  assert.equal(build.lines, 6);
});

test('un `##` dentro de un bloque de codigo no abre seccion', () => {
  const audit = auditInstructions('## Uno\n```md\n## dos\n```\ntexto\n');
  assert.deepEqual(audit.sections.map((section) => section.heading), ['Uno']);
});

test('detecta titulos repetidos', () => {
  const audit = auditInstructions(DOC);
  assert.deepEqual(audit.duplicates, ['Build']);
});

test('el arbol marca las hojas y el peso de cada subarbol', () => {
  const audit = auditInstructions(DOC);
  const title = audit.tree.find((item) => item.heading === 'Proyecto');
  assert.equal(title.leaf, false);
  assert.equal(title.startLine, 1);
  assert.equal(title.endLine, 18);

  const consola = audit.tree.find((item) => item.heading === 'Consola');
  assert.equal(consola.leaf, false, 'Consola tiene una subseccion');

  const detalle = audit.tree.find((item) => item.heading === 'Detalle');
  assert.equal(detalle.leaf, true);
  assert.equal(detalle.level, 3);
  assert.equal(detalle.startLine, 14);
  assert.ok(detalle.bytes < consola.bytes, 'el subarbol pesa mas que la hoja');
  // Las dos apariciones de Build son hojas separadas.
  assert.equal(audit.tree.filter((item) => item.heading === 'Build' && item.leaf).length, 2);
});

test('sin titulos devuelve una sola seccion con todo', () => {
  const audit = auditInstructions('linea uno\nlinea dos\n');
  assert.equal(audit.sections.length, 1);
  assert.equal(audit.sections[0].heading, '(sin secciones)');
  assert.equal(audit.sections[0].lines, 2);
  assert.equal(audit.duplicates.length, 0);
});

test('un archivo vacio no inventa secciones', () => {
  const audit = auditInstructions('');
  assert.equal(audit.bytes, 0);
  assert.equal(audit.sections.length, 0);
  assert.equal(audit.lines, 0);
});

test('cuenta el cierre de un fence con otro caracter como texto', () => {
  const audit = auditInstructions('## A\n```js\n~~~\nsigue codigo\n```\n');
  // El `~~~` no cierra un fence de backticks: es parte del bloque.
  assert.equal(audit.fences, 1);
  assert.deepEqual(audit.sections.map((section) => section.heading), ['A']);
});
