import path from 'node:path';
import {
  loadConfig,
  loadInstructions,
  inspectInstructions,
  instructionWarning,
  Store,
  scopeDirective,
  normalizeEffort,
  runObjective,
  runCriterion,
  normalizeObjective,
  evaluatePermission,
  buildAttemptMessages,
} from '../lib/core.js';
import { parse, databasePath, num } from '../lib/util.js';
import { buildSystemPrompt, runTurn, createPrinter, resolveCliProvider } from '../lib/runtime.js';
import { createCliToolset } from '../lib/toolset.js';
import { color } from '../ui/color.js';

const OPTIONS = {
  provider: { type: 'string' },
  model: { type: 'string' },
  dir: { type: 'string' },
  session: { type: 'string' },
  continue: { type: 'boolean', short: 'c' },
  json: { type: 'boolean' },
  'max-steps': { type: 'string' },
  system: { type: 'string' },
  tools: { type: 'string' },
  'no-tools': { type: 'boolean' },
  strict: { type: 'boolean' },
  'no-strict': { type: 'boolean' },
  effort: { type: 'string' },
  goal: { type: 'string' },
  attempts: { type: 'string' },
  'max-tokens': { type: 'string' },
  'max-minutes': { type: 'string' },
  criteria: { type: 'string', multiple: true },
  url: { type: 'string', multiple: true },
  yes: { type: 'boolean', short: 'y' },
  help: { type: 'boolean', short: 'h' },
};

export async function runCommand(argv) {
  const { values, positionals } = parse(argv, OPTIONS);
  if (values.help) {
    printHelp();
    return 0;
  }

  const prompt = positionals.join(' ').trim();
  if (!prompt) {
    console.error(color.red('Falta el prompt. Uso: tamnora run "<prompt>"'));
    return 1;
  }

  const cwd = values.dir ? path.resolve(values.dir) : process.cwd();
  const config = await loadConfig(cwd);
  const instructions = await loadInstructions(cwd, config.instructions);
  const instructionsReport = await inspectInstructions(cwd, config.instructions, {
    warn: config.instructionsWarn,
  });
  const instructionsNotice = instructionWarning(instructionsReport);
  if (instructionsNotice) console.error(color.yellow(`⚠ ${instructionsNotice}`));
  const store = new Store(databasePath());
  const { providerId, model, baseUrl, apiKey, customProviders } = resolveCliProvider(store, config, {
    provider: values.provider,
    model: values.model,
  });
  if (!model) {
    console.error(color.red('Falta el modelo (usá --model, Ajustes o "model" en tamnora.json).'));
    store.close();
    return 1;
  }

  // Local, workspace-scoped tools (combined with any configured MCP servers).
  const enabled = values['no-tools']
    ? []
    : values.tools
      ? String(values.tools).split(',').map((s) => s.trim()).filter(Boolean)
      : Array.isArray(config.tools) && config.tools.length
        ? config.tools
        : undefined;
  const toolset = await createCliToolset({
    cwd,
    config,
    store,
    enabled,
    permissions: config.permissions,
    yes: Boolean(values.yes),
  });

  let sessionId = values.session;
  let history = [];
  if (sessionId) {
    if (!store.getSession(sessionId)) {
      console.error(color.red(`Sesión no encontrada: ${sessionId}`));
      store.close();
      return 1;
    }
    history = store.getMessages(sessionId);
  } else if (values.continue) {
    const latest = store.latestSession();
    if (latest) {
      sessionId = latest.id;
      history = store.getMessages(sessionId);
    }
  }
  if (!sessionId) {
    sessionId = store.createSession({ title: prompt.slice(0, 60), provider: providerId, model, cwd });
  }

  const printer = createPrinter({ json: values.json });
  const controller = new AbortController();
  const onSigint = () => controller.abort();
  process.once('SIGINT', onSigint);

  const strict = values.strict ? true : values['no-strict'] ? false : store.getSetting('strictScope') === true;
  const effort = normalizeEffort(values.effort ?? store.getSetting('activeEffort') ?? config.effort);

  const objective = buildObjective(values);
  if (values.goal && !objective) {
    console.error(color.red('Error: --goal necesita al menos un --criteria <comando> o --url <http(s)> válido.'));
    return 1;
  }

  const systemPrompt = buildSystemPrompt(
    instructions,
    [values.system, toolset.mcpBlock(), toolset.skillsBlock(), scopeDirective(strict)].filter(Boolean).join('\n\n')
  );
  const permissions = config.permissions ?? {};

  // Un intento del agente. En modo objetivo cada intento suma el bloque del
  // objetivo y, del segundo en adelante, el informe de la verificacion anterior.
  const turn = (extra = []) =>
    runTurn({
      providerId,
      model,
      baseUrl,
      apiKey,
      customProviders,
      systemPrompt: [systemPrompt, ...extra.filter(Boolean)].join('\n\n'),
      history,
      input: prompt,
      maxRounds: num(values['max-steps'], config.maxRounds),
      maxTokens: config.maxTokens,
      maxDurationMs: config.maxDurationMs,
      maxOutputTokens: config.maxOutputTokens,
      promptCaching: config.promptCaching === true,
      reasoningEffort: effort,
      signal: controller.signal,
      tools: toolset.definitions,
      execute: toolset.execute,
      onEvent: printer.onEvent,
    });

  try {
    let result;
    let objectiveView;
    if (objective) {
      const outcome = await runObjective({
        objective,
        runAttempt: async ({ attempt, report }) => {
          const extra = buildAttemptMessages(objective, { attempt, report }).map((message) => message.content);
          const { result: attemptResult, newMessages } = await turn(extra);
          store.addMessages(sessionId, newMessages);
          return attemptResult;
        },
        verify: async ({ criteria }) => {
          const results = [];
          for (const criterion of criteria) {
            // Misma semantica que el resto del CLI: sin UI, `ask` se deniega salvo --yes.
            const decision =
              criterion.kind === 'run' ? evaluatePermission('bash', { command: criterion.run }, permissions) : 'allow';
            const allowed = decision === 'allow' || (decision === 'ask' && Boolean(values.yes));
            results.push(
              allowed
                ? await runCriterion(criterion, { root: cwd, signal: controller.signal })
                : { error: 'permiso denegado para el comando del criterio', retryable: false }
            );
          }
          return results;
        },
        signal: controller.signal,
        onEvent: (event) => {
          if (event.type === 'verify') {
            process.stderr.write(color.dim(`\n[verificación] ${event.ok ? 'cumplido' : 'falla'}\n`));
          }
        },
      });
      printer.finish();
      result = outcome.lastRun ?? {};
      objectiveView = {
        goal: objective.goal,
        attempts: outcome.attempts,
        met: outcome.stopReason === 'objective_met',
        results: outcome.results,
      };
      process.stderr.write(`\n${outcome.report}\n`);
      store.touchSession(sessionId, { provider: providerId, model });
      if (values.json) {
        process.stdout.write(
          `${JSON.stringify(
            {
              output: result.content,
              stopReason: outcome.stopReason,
              rounds: result.rounds,
              sessionId,
              provider: providerId,
              model,
              objective: objectiveView,
            },
            null,
            2
          )}\n`
        );
      } else {
        process.stderr.write(color.dim(`\nsession ${sessionId}\n`));
      }
      return outcome.stopReason === 'objective_met' ? 0 : 1;
    }

    const { result: single, newMessages } = await turn();
    result = single;
    printer.finish();
    store.addMessages(sessionId, newMessages);
    store.touchSession(sessionId, { provider: providerId, model });

    if (values.json) {
      process.stdout.write(
        `${JSON.stringify(
          {
            output: result.content,
            stopReason: result.stopReason,
            rounds: result.rounds,
            sessionId,
            provider: providerId,
            model,
            objective: objectiveView,
          },
          null,
          2
        )}\n`
      );
    } else {
      process.stderr.write(color.dim(`\nsession ${sessionId}\n`));
    }
    return 0;
  } catch (err) {
    if (err.name === 'AbortError') {
      process.stderr.write('\n');
      return 130;
    }
    console.error(color.red(`\nError: ${err.message}`));
    return 1;
  } finally {
    process.removeListener('SIGINT', onSigint);
    toolset.close();
    store.close();
  }
}

/** Arma el objetivo desde `--goal` + `--criteria` (comandos) y `--url` (GET 200). */
function buildObjective(values) {
  const goal = typeof values.goal === 'string' ? values.goal.trim() : '';
  if (!goal) return null;
  const criteria = [];
  for (const run of values.criteria ?? []) if (String(run).trim()) criteria.push({ run: String(run).trim() });
  for (const url of values.url ?? []) if (String(url).trim()) criteria.push({ url: String(url).trim() });
  const limits = {};
  const attempts = num(values.attempts, 0);
  const tokens = num(values['max-tokens'], 0);
  const minutes = num(values['max-minutes'], 0);
  if (attempts > 0) limits.maxAttempts = Math.round(attempts);
  if (tokens > 0) limits.maxTokens = Math.round(tokens);
  if (minutes > 0) limits.maxDurationMs = Math.round(minutes * 60000);
  return normalizeObjective({ goal, criteria, ...limits });
}

function printHelp() {
  console.log(`Uso: tamnora run "<prompt>" [opciones]

Opciones:
  --provider <id>    Proveedor (openrouter, deepseek, groq, ollama, ...)
  --model <id>       Modelo a usar
  --dir <path>       Directorio del proyecto (tamnora.json / AGENTS.md)
  --session <id>     Continuar una sesión existente
  -c, --continue     Continuar la última sesión
  --system <texto>   Instrucciones extra de sistema
  --max-steps <n>    Techo de rondas de herramientas (0 = sin límite, default)
  --tools <lista>    Tools habilitadas (coma), ej. read,list,grep
  --no-tools         Deshabilitar todas las tools
  --strict           Hacer solo lo pedido (estricto)
  --no-strict        Desactivar el modo estricto
  --effort <nivel>   Esfuerzo de razonamiento: off | low | medium | high | max
  --goal <texto>     Objetivo con criterio verificable: no termina hasta cumplirlo
  --attempts <n>     Intentos del objetivo (default 2)
  --max-tokens <n>   Presupuesto de tokens del objetivo entero (0 = sin tope)
  --max-minutes <n>  Presupuesto de tiempo del objetivo, en minutos
  --criteria <cmd>   Criterio: el comando debe salir 0 (repetible)
  --url <http(s)>    Criterio: la URL debe responder 200 (repetible)
  -y, --yes          Aprobar automáticamente los permisos "ask"
  --json             Salida JSON (sin streaming)`);
}
