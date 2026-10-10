import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  memoryRoot,
  memorySlug,
  isMemoryTopic,
  readMemoryIndex,
  listMemoryTopics,
  readMemoryTopic,
  writeMemory,
  writeIndex as writeMemoryIndex,
  deleteMemory,
  searchMemory,
  memoryPrompt,
} from '../src/memory/index.js';

async function workspace() {
  return mkdtemp(path.join(tmpdir(), 'tamnora-memory-'));
}

test('memorySlug / isMemoryTopic normalize names', () => {
  assert.equal(memorySlug('Revisión de PR!'), 'revisi-n-de-pr');
  assert.equal(isMemoryTopic('build.md'), true);
  assert.equal(isMemoryTopic('MEMORY.md'), false);
  assert.equal(isMemoryTopic('../evil.md'), false);
  assert.equal(isMemoryTopic('note.txt'), false);
});

test('writeMemory creates a topic file and an index line', async () => {
  const cwd = await workspace();
  const saved = await writeMemory(cwd, { topic: 'arquitectura', title: 'Arquitectura', content: 'Usa SQLite.' });
  assert.equal(saved.name, 'arquitectura.md');

  const file = await readFile(path.join(memoryRoot(cwd), 'arquitectura.md'), 'utf8');
  assert.match(file, /# Arquitectura/);
  assert.match(file, /Usa SQLite\./);

  const index = readMemoryIndex(cwd);
  assert.match(index, /arquitectura\.md/);
  assert.match(index, /Arquitectura/);

  const topics = listMemoryTopics(cwd);
  assert.deepEqual(topics.map((t) => t.name), ['arquitectura.md']);
  assert.equal(topics[0].title, 'Arquitectura');
});

test('upsert keeps a single index line per topic', async () => {
  const cwd = await workspace();
  await writeMemory(cwd, { topic: 'deploy', content: 'primero' });
  await writeMemory(cwd, { topic: 'deploy', content: 'segundo' });
  const lines = readMemoryIndex(cwd)
    .split(/\r?\n/)
    .filter((l) => l.includes('deploy.md'));
  assert.equal(lines.length, 1);
});

test('readMemoryTopic returns null for invalid names', async () => {
  const cwd = await workspace();
  assert.equal(readMemoryTopic(cwd, '../x.md'), null);
  assert.equal(readMemoryTopic(cwd, 'missing.md'), null);
});

test('deleteMemory removes the file and its index line', async () => {
  const cwd = await workspace();
  await writeMemory(cwd, { topic: 'temp', content: 'algo' });
  assert.equal(await deleteMemory(cwd, 'temp.md'), true);
  assert.equal(readMemoryTopic(cwd, 'temp.md'), null);
  assert.doesNotMatch(readMemoryIndex(cwd), /temp\.md/);
});

test('writeMemoryIndex replaces the whole index (capped)', async () => {
  const cwd = await workspace();
  await writeMemoryIndex(cwd, '# Memoria\n\n- a\n- b');
  assert.match(readMemoryIndex(cwd), /- a/);
});

test('searchMemory finds matches in index and topics', async () => {
  const cwd = await workspace();
  await writeMemory(cwd, { topic: 'api', content: 'El endpoint es /v1/lento.' });
  const hits = searchMemory(cwd, 'lento');
  assert.ok(hits.some((h) => h.name === 'api.md'));
  assert.ok(hits.every((h) => /lento/.test(h.snippet)));
  assert.deepEqual(searchMemory(cwd, 'inexistente'), []);
});

test('memoryPrompt is empty without memory and includes the index otherwise', async () => {
  const cwd = await workspace();
  assert.equal(memoryPrompt(cwd), '');
  await writeMemory(cwd, { topic: 'notas', title: 'Notas', content: 'Recordar X.' });
  const prompt = memoryPrompt(cwd);
  assert.match(prompt, /Memoria del proyecto/);
  assert.match(prompt, /notas\.md/);
});
