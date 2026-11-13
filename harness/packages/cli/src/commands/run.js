import path from 'node:path';
import { loadConfig, loadInstructions, Store, scopeDirective, normalizeEffort } from '../lib/core.js';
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

  try {
    const { result, newMessages } = await runTurn({
      providerId,
      model,
      baseUrl,
      apiKey,
      customProviders,
      systemPrompt: buildSystemPrompt(
        instructions,
        [values.system, toolset.mcpBlock(), toolset.skillsBlock(), scopeDirective(strict)].filter(Boolean).join('\n\n')
      ),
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
  --strict           Hacer solo lo pedido (estricto)   --no-strict
  --effort <nivel>   Esfuerzo de razonamiento: off | low | medium | high | max
  -y, --yes          Aprobar automáticamente los permisos "ask"
  --json             Salida JSON (sin streaming)`);
}
