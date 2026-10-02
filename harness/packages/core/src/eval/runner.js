import { createTaskWorkspace } from './task.js';
import { runTask } from './runTask.js';
import { runScorers } from './scorers.js';
import { createTools } from '../tools/index.js';

function safeParse(value) {
  if (value && typeof value === 'object') return value;
  if (typeof value !== 'string') return {};
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

export function extractToolCalls(messages = []) {
  const calls = [];
  for (const message of messages) {
    if (message.role === 'assistant' && Array.isArray(message.tool_calls)) {
      for (const call of message.tool_calls) {
        calls.push({
          name: call.function?.name ?? call.name,
          args: safeParse(call.function?.arguments ?? call.arguments),
        });
      }
    }
  }
  return calls;
}

async function pool(items, limit, worker) {
  const results = new Array(items.length);
  let index = 0;
  const size = Math.max(1, Math.min(limit || 1, items.length || 1));
  const runners = Array.from({ length: size }, async () => {
    while (true) {
      const i = index++;
      if (i >= items.length) break;
      results[i] = await worker(items[i], i);
    }
  });
  await Promise.all(runners);
  return results;
}

/**
 * Run an evaluation dataset: tasks × models × trials, each in an isolated
 * workspace, scored and (optionally) persisted.
 *
 * @param {object} opts
 * @param {object[]} opts.tasks
 * @param {string[]} opts.models
 * @param {string} opts.providerId
 * @param {string} [opts.baseUrl]
 * @param {string} [opts.apiKey]
 * @param {object[]} [opts.customProviders]
 * @param {string} [opts.systemPrompt]
 * @param {string} [opts.rootDir] - base dir for task fixtures
 * @param {number} [opts.trials]
 * @param {number} [opts.concurrency]
 * @param {string[]} [opts.enabledTools]
 * @param {object} [opts.permissions]
 * @param {boolean} [opts.yes]
 * @param {Function} [opts.judge]
 * @param {object} [opts.store]
 * @param {string} [opts.runId]
 * @param {Function} [opts.onProgress]
 * @param {AbortSignal} [opts.signal]
 */
export async function runDataset({
  tasks,
  models,
  providerId,
  baseUrl,
  apiKey,
  customProviders = [],
  systemPrompt,
  rootDir = process.cwd(),
  trials = 1,
  concurrency = 1,
  enabledTools,
  permissions,
  yes = false,
  judge,
  store,
  runId,
  onProgress,
  signal,
}) {
  const jobs = [];
  for (const task of tasks) {
    for (const model of models) {
      for (let trial = 0; trial < trials; trial++) jobs.push({ task, model, trial });
    }
  }

  return pool(jobs, concurrency, async ({ task, model, trial }) => {
    const workspace = await createTaskWorkspace(task, { rootDir });
    const tools = createTools({ root: workspace.dir, enabled: enabledTools, permissions, yes });
    const startedAt = Date.now();
    let result = null;
    let error = null;

    try {
      result = await runTask(
        {
          ...task,
          provider: providerId,
          model,
          baseUrl: task.baseUrl ?? baseUrl,
          apiKey: task.apiKey ?? apiKey,
          customProviders: task.customProviders ?? customProviders,
          systemPrompt: task.systemPrompt || systemPrompt,
          tools: tools.definitions.length ? tools.definitions : undefined,
        },
        { env: process.env, execute: tools.execute, signal }
      );
    } catch (err) {
      error = err.message;
    }

    const toolCalls = extractToolCalls(result?.messages ?? []);
    let scoring = { passed: false, score: 0, details: [] };
    if (!error) {
      scoring = await runScorers(task, {
        output: result.content,
        toolCalls,
        workspaceDir: workspace.dir,
        input: task.input,
        judge,
      });
    }
    await workspace.cleanup();

    const entry = {
      runId,
      taskId: task.id ?? String(task.input ?? '').slice(0, 40),
      model,
      trial,
      output: result?.content ?? null,
      passed: Boolean(scoring.passed),
      score: scoring.score,
      durationMs: Date.now() - startedAt,
      error,
      toolCalls,
      trace: { rounds: result?.rounds, stopReason: result?.stopReason, scorers: scoring.details, error },
    };

    if (store) store.addRunResult(entry);
    onProgress?.(entry);
    return entry;
  });
}
