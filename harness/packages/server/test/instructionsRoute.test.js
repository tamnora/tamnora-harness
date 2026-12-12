// `GET /api/instructions`: mide las instrucciones del proyecto (con desglose por
// seccion) para `/evaluar-agents`. Solo lectura, sin escribir nada.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer } from './helpers.js';

const DOC = [
  '# Proyecto',
  '',
  'Intro del proyecto.',
  '',
  '## Build',
  '```bash',
  'pnpm test',
  '```',
  'Texto del build. '.repeat(1000),
  '',
  '## Consola',
  'Texto de la consola. '.repeat(1000),
  '',
].join('\n');

async function project() {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-instr-api-'));
  await writeFile(path.join(cwd, 'AGENTS.md'), DOC);
  await mkdir(path.join(cwd, '.tamnora', 'rules'), { recursive: true });
  await writeFile(
    path.join(cwd, '.tamnora', 'rules', 'api.md'),
    '---\nname: api\npaths: server/**, docs/**\n---\nRegla de la API.\n'
  );
  return cwd;
}

test('GET /api/instructions mide el archivo, lo parte por secciones y lista las reglas', async () => {
  const cwd = await project();
  const { instance, base } = await startServer({ cwd });
  try {
    const res = await fetch(`${base}/api/instructions?cwd=${encodeURIComponent(cwd)}&context=50000`);
    assert.equal(res.status, 200);
    const data = await res.json();

    assert.equal(data.cwd, cwd);
    assert.equal(data.files.length, 1);
    const file = data.files[0];
    assert.equal(file.file, 'AGENTS.md');
    assert.equal(file.bytes, Buffer.byteLength(DOC, 'utf8'));
    assert.ok(file.tokens > 8000, `esperaba un archivo grande, fue ${file.tokens} tokens`);
    assert.deepEqual(
      file.sections.map((section) => section.heading),
      ['(entrada)', 'Build', 'Consola']
    );
    assert.equal(file.sections[1].startLine, 5);
    assert.equal(file.fences, 1);

    assert.equal(data.level, 'warn');
    assert.ok(data.percent >= 16, `percent inesperado: ${data.percent}`);
    assert.match(data.warning, /Instrucciones/);
    assert.deepEqual(data.rules, [{ id: '.tamnora/rules/api.md', name: 'api', paths: ['server/**', 'docs/**'] }]);
  } finally {
    await instance.close();
  }
});

test('sin AGENTS.md informa vacio en vez de romper', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-instr-api-'));
  const { instance, base } = await startServer({ cwd });
  try {
    const data = await (await fetch(`${base}/api/instructions?cwd=${encodeURIComponent(cwd)}`)).json();
    assert.deepEqual(data.files, []);
    assert.equal(data.level, 'ok');
    assert.equal(data.warning, null);
    assert.equal(data.percent, null);
  } finally {
    await instance.close();
  }
});

test('una carpeta inexistente es 400', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-instr-api-'));
  const { instance, base } = await startServer({ cwd });
  try {
    const base2 = new URL('/api/instructions', base);
    base2.searchParams.set('cwd', path.join(cwd, 'no-existe'));
    const res = await fetch(base2);
    assert.equal(res.status, 400);
  } finally {
    await instance.close();
  }
});
