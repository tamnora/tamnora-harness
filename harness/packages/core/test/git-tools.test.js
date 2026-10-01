import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { executors } from '../src/tools/index.js';

const git_tools = executors.EXECUTORS;

function git(cwd, args) {
  return execFileSync('git', args, { cwd, stdio: 'ignore', windowsHide: true });
}

test('git tools read status/log and commit', async (t) => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-git-'));
  try {
    git(cwd, ['init']);
  } catch {
    t.skip('git no disponible');
    return;
  }
  git(cwd, ['config', 'user.email', 'test@tamnora.local']);
  git(cwd, ['config', 'user.name', 'Tamnora Test']);
  await writeFile(path.join(cwd, 'a.txt'), 'hola\n');

  const status = await git_tools.git_status(cwd, {});
  assert.match(status, /a\.txt|\?\?/);

  const commit = await git_tools.git_commit(cwd, { message: 'primer commit', files: ['a.txt'] });
  assert.match(commit, /primer commit/i);

  const log = await git_tools.git_log(cwd, { limit: 5 });
  assert.match(log, /primer commit/);

  // El working tree quedo limpio tras commitear.
  const clean = await git_tools.git_status(cwd, {});
  assert.match(clean, /##/);
});

test('git_commit requires a message', async () => {
  const out = await git_tools.git_commit(process.cwd(), {});
  assert.match(out, /falta "message"/i);
});
