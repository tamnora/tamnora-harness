import { mkdtemp, cp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * Create an isolated workspace for a task. If the task has a `fixture`
 * (a directory, relative to `rootDir`), it is copied into the workspace.
 *
 * @param {object} task
 * @param {{rootDir?: string, parentDir?: string}} [opts]
 * @returns {Promise<{dir:string, parent:string, cleanup:()=>Promise<void>}>}
 */
export async function createTaskWorkspace(task, { rootDir = process.cwd(), parentDir } = {}) {
  const parent = parentDir ?? (await mkdtemp(path.join(tmpdir(), 'tamnora-task-')));
  const dir = path.join(parent, 'workspace');
  await mkdir(dir, { recursive: true });

  if (task.fixture) {
    const source = path.isAbsolute(task.fixture)
      ? task.fixture
      : path.resolve(rootDir, task.fixture);
    await cp(source, dir, { recursive: true });
  }

  const cleanup = async () => {
    if (task.keepWorkspace) return;
    await rm(parent, { recursive: true, force: true }).catch(() => {});
  };

  return { dir, parent, cleanup };
}

/**
 * Normalize a task's `expect` field into a list of scorer specs.
 * Accepts a string, a single object, or an array; also supports shorthand keys.
 */
export function normalizeExpect(expect) {
  if (expect === undefined || expect === null) return [];
  if (typeof expect === 'string') return [{ type: 'contains', value: expect }];
  if (Array.isArray(expect)) return expect.map(normalizeSpec);
  return [normalizeSpec(expect)];
}

function normalizeSpec(spec) {
  if (typeof spec === 'string') return { type: 'contains', value: spec };
  if (spec.type) return spec;
  if ('contains' in spec) return { type: 'contains', value: spec.contains };
  if ('equals' in spec) return { type: 'exact', value: spec.equals };
  if ('regex' in spec) return { type: 'regex', pattern: spec.regex };
  if ('jsonSchema' in spec) return { type: 'jsonSchema', schema: spec.jsonSchema };
  if ('toolCalled' in spec) return { type: 'toolCalled', name: spec.toolCalled };
  if ('fileExists' in spec) return { type: 'fileExists', path: spec.fileExists };
  if ('fileContains' in spec) {
    return { type: 'fileContains', path: spec.fileContains.path, value: spec.fileContains.value };
  }
  if ('script' in spec) return { type: 'script', command: spec.script };
  if ('llmJudge' in spec) return { type: 'llmJudge', criteria: spec.llmJudge };
  return { type: 'unknown', raw: spec };
}
