import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { detectProcs, packageManager, DEFAULT_PROCESS_ALLOW } from '../src/procs/detect.js';

test('detectProcs finds node dev scripts with the right package manager', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tamnora-proc-'));
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ scripts: { dev: 'vite', test: 'x' } }));
  await writeFile(path.join(dir, 'pnpm-lock.yaml'), '');
  assert.equal(packageManager(dir), 'pnpm');

  const chips = detectProcs(dir);
  const dev = chips.find((c) => c.command === 'pnpm' && c.args.includes('dev'));
  assert.ok(dev);
  assert.equal(dev.cwd, dir);
  assert.ok(DEFAULT_PROCESS_ALLOW.includes('pnpm'));
});

test('detectProcs falls back to npm and detects php entrypoints', async () => {
  const nodeDir = await mkdtemp(path.join(tmpdir(), 'tamnora-proc-'));
  await writeFile(path.join(nodeDir, 'package.json'), JSON.stringify({ scripts: { start: 'node app.js' } }));
  assert.equal(packageManager(nodeDir), 'npm');
  assert.ok(detectProcs(nodeDir).some((c) => c.command === 'npm' && c.args.includes('start')));

  const phpDir = await mkdtemp(path.join(tmpdir(), 'tamnora-proc-'));
  await mkdir(path.join(phpDir, 'public'));
  await writeFile(path.join(phpDir, 'public', 'index.php'), '<?php');
  const chips = detectProcs(phpDir);
  const php = chips.find((c) => c.command === 'php');
  assert.ok(php);
  assert.equal(php.args[0], '-S');
});

test('detectProcs offers a static server for plain HTML sites', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tamnora-proc-'));
  await writeFile(path.join(dir, 'index.html'), '<h1>hola</h1>');
  const chips = detectProcs(dir);
  const staticChip = chips.find((c) => c.port && c.args.some((a) => a.endsWith('static-server.mjs')));
  assert.ok(staticChip);
  assert.equal(staticChip.cwd, dir);
  assert.ok(staticChip.args.includes(dir));
});

test('detectProcs does not add the static chip when there is a dev script', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tamnora-proc-'));
  await writeFile(path.join(dir, 'index.html'), '<h1>hola</h1>');
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }));
  assert.ok(!detectProcs(dir).some((c) => c.args.some((a) => String(a).endsWith('static-server.mjs'))));
});
