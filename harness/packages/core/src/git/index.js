import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const GIT_TIMEOUT_MS = 8000;
const MAX_DIFF_CHARS = 200_000;
const MAX_STDERR_CHARS = 20_000;

/** Run `git <args>` in `root`. Never rejects; resolves `{ code, stdout, stderr }`. */
function runGit(root, args, { timeout = GIT_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn('git', args, { cwd: root, windowsHide: true });
    } catch (error) {
      resolve({ code: -1, stdout: '', stderr: `Error ejecutando git: ${error.message}` });
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // already gone
      }
      finish({ code: -1, stdout, stderr: stderr || 'git: tiempo de espera agotado' });
    }, timeout);
    child.stdout?.on('data', (chunk) => {
      if (stdout.length < MAX_DIFF_CHARS) stdout += chunk.toString();
    });
    child.stderr?.on('data', (chunk) => {
      if (stderr.length < MAX_STDERR_CHARS) stderr += chunk.toString();
    });
    child.on('error', (error) => {
      finish({ code: -1, stdout, stderr: `Error ejecutando git: ${error.message}` });
    });
    child.on('close', (code) => finish({ code: code ?? -1, stdout, stderr }));
  });
}

/** Fast synchronous check for a `.git` entry in the workspace root. */
export function isGitRepo(root) {
  return Boolean(root) && fs.existsSync(path.join(root, '.git'));
}

function parseBranch(text) {
  let value = String(text ?? '').trim();
  let ahead = 0;
  let behind = 0;
  const flags = value.match(/\[(.+?)\]\s*$/);
  if (flags) {
    const a = flags[1].match(/ahead (\d+)/);
    const b = flags[1].match(/behind (\d+)/);
    if (a) ahead = Number(a[1]);
    if (b) behind = Number(b[1]);
    value = value.slice(0, flags.index).trim();
  }
  const dots = value.indexOf('...');
  if (dots !== -1) value = value.slice(0, dots);
  value = value.replace(/^No commits yet on /, '').trim();
  return { branch: value || '(sin rama)', ahead, behind };
}

function classify(index, worktree) {
  const pair = `${index}${worktree}`;
  if (pair === '??') return 'untracked';
  if (pair === '!!') return 'ignored';
  if (index === 'U' || worktree === 'U' || pair === 'AA' || pair === 'DD') return 'conflicted';
  if (index === 'R' || worktree === 'R') return 'renamed';
  if (index === 'A' || worktree === 'A') return 'added';
  if (index === 'D' || worktree === 'D') return 'deleted';
  if (index === 'M' || worktree === 'M') return 'modified';
  return 'modified';
}

/** Parse `git status --porcelain=v1 -z --branch` output. */
function parseStatus(raw) {
  const tokens = String(raw ?? '').split('\0').filter((token) => token.length > 0);
  let branch = null;
  let ahead = 0;
  let behind = 0;
  const entries = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.startsWith('## ')) {
      ({ branch, ahead, behind } = parseBranch(token.slice(3)));
      continue;
    }
    const index = token[0] ?? ' ';
    const worktree = token[1] ?? ' ';
    let origPath = null;
    if (index === 'R' || worktree === 'R') {
      origPath = tokens[i + 1] ?? null;
      i++;
    }
    entries.push({
      path: token.slice(3),
      origPath,
      index,
      worktree,
      status: classify(index, worktree),
    });
  }
  return { isRepo: true, branch, ahead, behind, entries };
}

/**
 * Working-tree status as structured data.
 * @returns {Promise<{isRepo:boolean,branch:string|null,ahead:number,behind:number,entries:Array}>}
 */
export async function gitStatus(root) {
  const result = await runGit(root, ['status', '--porcelain=v1', '-z', '--branch']);
  if (result.code !== 0) {
    return { isRepo: false, branch: null, ahead: 0, behind: 0, entries: [] };
  }
  return parseStatus(result.stdout);
}

/** Build a `new file` unified diff for an untracked path (no `--no-index` needed). */
async function untrackedDiff(root, target) {
  let stat;
  try {
    stat = await fsp.stat(path.resolve(root, target));
  } catch {
    return `# ${target}: no se pudo leer el archivo.\n`;
  }
  if (stat.isDirectory()) return `# ${target}: carpeta sin seguimiento (sin diff)\n`;
  if (stat.size > MAX_DIFF_CHARS) return `# ${target}: archivo demasiado grande para mostrar el diff.\n`;
  let buffer;
  try {
    buffer = await fsp.readFile(path.resolve(root, target));
  } catch (error) {
    return `# ${target}: ${error.message}\n`;
  }
  if (buffer.includes(0)) return `# ${target}: archivo binario (sin diff).\n`;
  const lines = buffer.toString('utf8').replace(/\r\n/g, '\n').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  const header =
    `diff --git a/${target} b/${target}\n` +
    `new file mode 100644\n--- /dev/null\n+++ b/${target}\n` +
    `@@ -0,0 +1,${lines.length} @@\n`;
  return header + lines.map((line) => `+${line}`).join('\n') + '\n';
}

/**
 * Unified diff for a single path (or the whole tree if `path` is empty).
 * @returns {Promise<{ok:boolean,diff:string,staged:boolean,untracked:boolean,error?:string}>}
 */
export async function gitDiff(root, { path: filePath, staged = false } = {}) {
  const target = String(filePath ?? '').trim();
  const args = ['diff', '--no-color'];
  if (staged) args.push('--staged');
  if (target) {
    const status = await gitStatus(root);
    if (!status.isRepo) return { ok: false, error: 'No es un repositorio git.' };
    const entry = status.entries.find((e) => e.path === target || e.origPath === target);
    if (entry?.status === 'untracked') {
      const diff = (await untrackedDiff(root, target)).slice(0, MAX_DIFF_CHARS);
      return { ok: true, diff, staged: false, untracked: true };
    }
  }
  if (target) args.push('--', target);
  const result = await runGit(root, args);
  if (result.code !== 0 && !result.stdout) {
    return { ok: false, error: result.stderr.trim() || 'git diff falló.' };
  }
  return { ok: true, diff: result.stdout.slice(0, MAX_DIFF_CHARS), staged, untracked: false };
}
