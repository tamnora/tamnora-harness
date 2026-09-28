import path from 'node:path';
import { loadDataset, runDataset, summarize, createJudge } from '../lib/core.js';
import { openSse, readJson, sendError, sendJson } from '../lib/http.js';

function toNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function registerEval(route, ctx) {
  route('POST', '/api/eval', async ({ req, res }) => {
    const body = await readJson(req);

    let tasks = Array.isArray(body.tasks) ? body.tasks : [];
    if (!tasks.length && body.dataset) {
      try {
        tasks = await loadDataset(path.resolve(ctx.cwd, String(body.dataset)));
      } catch (error) {
        return sendError(res, 400, `No se pudo leer el dataset: ${error?.message ?? error}`);
      }
    }
    if (!tasks.length) return sendError(res, 400, 'Faltan tareas ("tasks" o "dataset").');

    const models = (Array.isArray(body.models) ? body.models : [body.model])
      .filter(Boolean)
      .map(String);
    if (!models.length) return sendError(res, 400, 'Falta "models".');

    const providerId = body.provider || ctx.effectiveProviderId();
    const trials = toNumber(body.trials, 1);
    const concurrency = toNumber(body.concurrency, 1);
    const baseUrl = body.baseUrl || ctx.providerSettings(providerId).baseUrl;
    const apiKey = ctx.apiKeyFor(providerId);

    const enabledTools = Array.isArray(body.tools) && body.tools.length ? body.tools : ctx.config.tools;

    const judge = body.judgeModel
      ? createJudge({ providerId, model: body.judgeModel, baseUrl, apiKey })
      : undefined;

    const sse = openSse(req, res);
    const controller = new AbortController();
    req.on('close', () => controller.abort());

    const runId = ctx.store.createRun({
      dataset: body.name || body.dataset || 'inline',
      config: { providerId, models, trials, concurrency, tools: enabledTools ?? 'all' },
    });
    sse.event('run', { runId, total: tasks.length * models.length * trials });

    const startedAt = Date.now();
    try {
      const results = await runDataset({
        tasks,
        models,
        providerId,
        baseUrl,
        apiKey,
        systemPrompt: ctx.systemPrompt,
        rootDir: ctx.cwd,
        trials,
        concurrency,
        enabledTools: Array.isArray(enabledTools) && enabledTools.length ? enabledTools : undefined,
        permissions: ctx.config.permissions,
        yes: body.yes ?? ctx.yes,
        judge,
        store: ctx.store,
        runId,
        signal: controller.signal,
        onProgress: (entry) => sse.event('result', entry),
      });

      const summary = summarize(results);
      summary.durationMs = Date.now() - startedAt;
      const status =
        summary.errors && summary.passed === 0
          ? 'failed'
          : summary.errors
            ? 'done_with_errors'
            : 'done';
      ctx.store.finishRun(runId, { status, summary });
      sse.event('summary', { runId, summary });
    } catch (error) {
      if (error?.name === 'AbortError') sse.event('aborted', {});
      else sse.event('error', { message: error?.message ?? String(error) });
    } finally {
      sse.close();
    }
  });

  route('GET', '/api/runs', ({ res }) => {
    sendJson(res, 200, { runs: ctx.store.listRuns(50) });
  });

  route('GET', '/api/runs/:id', ({ res, params }) => {
    const run = ctx.store.getRun(params.id);
    if (!run) return sendError(res, 404, 'Run no encontrado.');
    sendJson(res, 200, { run, results: ctx.store.getRunResults(params.id) });
  });
}
