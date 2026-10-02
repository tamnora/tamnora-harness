import path from 'node:path';
import {
  loadConfig,
  loadInstructions,
  loadDataset,
  runDataset,
  summarize,
  createJudge,
  Store,
} from '../lib/core.js';
import { parse, databasePath, num } from '../lib/util.js';
import { buildSystemPrompt, resolveCliProvider } from '../lib/runtime.js';
import { color } from '../ui/color.js';

const OPTIONS = {
  provider: { type: 'string' },
  model: { type: 'string', multiple: true },
  dir: { type: 'string' },
  trials: { type: 'string' },
  concurrency: { type: 'string' },
  tools: { type: 'string' },
  'no-tools': { type: 'boolean' },
  'judge-model': { type: 'string' },
  yes: { type: 'boolean', short: 'y' },
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

function pct(value) {
  return `${Math.round(value * 100)}%`;
}

export async function evalCommand(argv) {
  const { values, positionals } = parse(argv, OPTIONS);
  if (values.help) {
    printHelp();
    return 0;
  }

  const datasetFile = positionals[0];
  if (!datasetFile) {
    console.error(color.red('Falta el dataset. Uso: tamnora eval <dataset.jsonl> [--model <id>]'));
    return 1;
  }

  const cwd = values.dir ? path.resolve(values.dir) : process.cwd();
  const config = await loadConfig(cwd);

  const tasks = await loadDataset(path.resolve(cwd, datasetFile));
  if (!tasks.length) {
    console.error(color.red('El dataset está vacío.'));
    return 1;
  }

  const instructions = await loadInstructions(cwd, config.instructions);
  const systemPrompt = buildSystemPrompt(instructions);
  const trials = num(values.trials, 1);
  const concurrency = num(values.concurrency, 1);

  const store = new Store(databasePath(cwd));
  const resolved = resolveCliProvider(store, config, { provider: values.provider, model: values.model });
  const providerId = resolved.providerId;
  const baseUrl = resolved.baseUrl;
  const apiKey = resolved.apiKey;
  const customProviders = resolved.customProviders;
  const models = (values.model?.length ? values.model : [resolved.model]).filter(Boolean);
  if (!models.length) {
    console.error(color.red('Falta el modelo (usá --model, Ajustes o "model" en tamnora.json).'));
    store.close();
    return 1;
  }

  const judge = createJudge({
    providerId,
    model: values['judge-model'] || config.judgeModel,
    baseUrl,
    apiKey,
    customProviders,
  });

  const enabledTools = values['no-tools']
    ? []
    : values.tools
      ? String(values.tools).split(',').map((s) => s.trim()).filter(Boolean)
      : Array.isArray(config.tools) && config.tools.length
        ? config.tools
        : undefined;

  const runId = store.createRun({
    dataset: datasetFile,
    config: { providerId, models, trials, concurrency, tools: enabledTools ?? 'all' },
  });
  const startedAt = Date.now();

  if (!values.json) {
    process.stderr.write(
      color.dim(
        `run ${runId} · ${tasks.length} tareas × ${models.length} modelos × ${trials} trials · concurrencia ${concurrency}\n`
      )
    );
  }

  const results = await runDataset({
    tasks,
    models,
    providerId,
    baseUrl,
    apiKey,
    customProviders,
    systemPrompt,
    rootDir: cwd,
    trials,
    concurrency,
    enabledTools,
    permissions: config.permissions,
    yes: Boolean(values.yes),
    judge,
    store,
    runId,
    onProgress(entry) {
      if (values.json) return;
      const mark = entry.error ? color.red('✗') : entry.passed ? color.green('✓') : color.yellow('·');
      const scorers = (entry.trace?.scorers ?? []).map((s) => `${s.scorer}:${s.passed ? 'ok' : 'no'}`).join(' ');
      const suffix = entry.error ? ` — ${entry.error}` : scorers ? ` [${scorers}]` : '';
      process.stdout.write(`${mark} ${entry.taskId} · ${entry.model}${suffix}\n`);
    },
  });

  const summary = summarize(results);
  summary.durationMs = Date.now() - startedAt;
  const status = summary.errors && summary.passed === 0 ? 'failed' : summary.errors ? 'done_with_errors' : 'done';
  store.finishRun(runId, { status, summary });
  store.close();

  if (values.json) {
    process.stdout.write(`${JSON.stringify({ runId, summary }, null, 2)}\n`);
  } else {
    printReport(summary, runId);
  }

  return summary.passed === 0 && summary.errors > 0 ? 1 : summary.passed < summary.total ? 1 : 0;
}

function printReport(summary, runId) {
  const lines = [];
  lines.push('');
  lines.push(color.bold(`Resultados (run ${runId})`));
  lines.push(color.dim('modelo'.padEnd(34) + 'pasó  total  pass  errores'));
  for (const m of summary.models) {
    lines.push(
      `${String(m.model).slice(0, 33).padEnd(34)}${String(m.passed).padStart(4)}${String(m.total).padStart(7)}${pct(m.passRate).padStart(6)}${String(m.errors).padStart(9)}`
    );
  }
  if (summary.scorers.length) {
    lines.push('');
    lines.push(color.dim('scorer'.padEnd(34) + 'pasó  total  pass'));
    for (const s of summary.scorers) {
      lines.push(
        `${String(s.scorer).slice(0, 33).padEnd(34)}${String(s.passed).padStart(4)}${String(s.total).padStart(7)}${pct(s.passRate).padStart(6)}`
      );
    }
  }
  lines.push('');
  lines.push(
    color.dim(
      `total ${summary.total} · ${summary.passed} ok · ${summary.errors} errores · ${(summary.durationMs / 1000).toFixed(1)}s`
    )
  );
  process.stderr.write(`${lines.join('\n')}\n`);
}

function printHelp() {
  console.log(`Uso: tamnora eval <dataset.jsonl> [opciones]

Opciones:
  --provider <id>      Proveedor
  --model <id>         Modelo (repetible para comparar varios)
  --trials <n>         Repeticiones por tarea/modelo (default: 1)
  --concurrency <n>    Tareas en paralelo (default: 1)
  --judge-model <id>   Modelo para el scorer llmJudge
  --dir <path>         Directorio del proyecto
  --tools <lista>      Tools habilitadas (coma)
  --no-tools           Deshabilitar tools
  -y, --yes            Aprobar automáticamente permisos "ask"
  --json               Salida JSON`);
}
