import path from 'node:path';
import readline from 'node:readline';
import {
  loadConfig,
  loadInstructions,
  Store,
  createTools,
  buildMcpRegistry,
  scopeDirective,
  normalizeEffort,
} from '../lib/core.js';
import { parse, databasePath, num } from '../lib/util.js';
import { buildSystemPrompt, runTurn, createPrinter, resolveCliProvider, mcpSettings, mcpIndexBlock } from '../lib/runtime.js';
import { color } from '../ui/color.js';

const OPTIONS = {
  provider: { type: 'string' },
  model: { type: 'string' },
  dir: { type: 'string' },
  'max-steps': { type: 'string' },
  tools: { type: 'string' },
  'no-tools': { type: 'boolean' },
  strict: { type: 'boolean' },
  'no-strict': { type: 'boolean' },
  effort: { type: 'string' },
  yes: { type: 'boolean', short: 'y' },
};

export async function replCommand(argv) {
  const { values } = parse(argv, OPTIONS);
  const cwd = values.dir ? path.resolve(values.dir) : process.cwd();
  const config = await loadConfig(cwd);

  const instructions = await loadInstructions(cwd, config.instructions);
  let systemExtra = '';
  let mcpBlock = '';
  const maxRounds = num(values['max-steps'], config.maxRounds);
  const store = new Store(databasePath(cwd));
  let strict = values.strict ? true : values['no-strict'] ? false : store.getSetting('strictScope') === true;
  let effort = normalizeEffort(values.effort ?? store.getSetting('activeEffort') ?? config.effort);
  const buildPrompt = () =>
    buildSystemPrompt(instructions, [systemExtra, mcpBlock, scopeDirective(strict)].filter(Boolean).join('\n\n'));
  const resolved = resolveCliProvider(store, config, { provider: values.provider, model: values.model });
  let providerId = resolved.providerId;
  let model = resolved.model;
  const baseUrl = resolved.baseUrl;
  const apiKey = resolved.apiKey;
  const customProviders = resolved.customProviders;
  if (!model) {
    console.error(color.red('Falta el modelo (usá --model, Ajustes o "model" en tamnora.json).'));
    store.close();
    return 1;
  }
  const sessionId = store.createSession({ title: 'REPL', provider: providerId, model, cwd });
  let history = [];
  let busy = false;

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: color.cyan('tamnora> '),
    historySize: 200,
  });

  // Interactive permission prompt for 'ask' tools.
  const onAsk = (name, args) =>
    new Promise((resolve) => {
      const detail = args?.command ?? args?.path ?? '';
      rl.question(
        color.yellow(`\npermitir ${name}${detail ? ` (${detail})` : ''}? [y/N] `),
        (answer) => resolve(/^y(es)?$/i.test(answer.trim()))
      );
    });

  let mcp = null;
  if (Array.isArray(config.mcp) && config.mcp.length) {
    try {
      mcp = await buildMcpRegistry(config.mcp);
    } catch (err) {
      process.stdout.write(color.yellow(`MCP: ${err.message}\n`));
    }
  }
  const { mode: mcpMode, pinned: mcpPinned } = mcpSettings(store, config);
  mcpBlock = mcpIndexBlock(mcp, { mode: mcpMode });
  const enabled = values['no-tools']
    ? []
    : values.tools
      ? String(values.tools).split(',').map((s) => s.trim()).filter(Boolean)
      : Array.isArray(config.tools) && config.tools.length
        ? config.tools
        : undefined;
  const { definitions: toolDefs, execute } = createTools({
    root: cwd,
    enabled,
    permissions: config.permissions,
    yes: Boolean(values.yes),
    onAsk,
    mcp,
    mcpMode,
    mcpPinned,
  });

  process.stdout.write(color.dim(`Tamnora REPL · ${providerId}/${model}${effort ? ` · esfuerzo ${effort}` : ''}\n`));
  process.stdout.write(color.dim(`workspace ${cwd}\n`));
  process.stdout.write(color.dim(`session ${sessionId} · /help para comandos · Ctrl+C para salir\n\n`));
  rl.prompt();

  rl.on('line', async (line) => {
    if (busy) return;
    const text = line.trim();
    if (!text) {
      rl.prompt();
      return;
    }

    if (text.startsWith('/')) {
      const [rawCmd, ...rest] = text.slice(1).split(/\s+/);
      const cmd = rawCmd.toLowerCase();
      const arg = rest.join(' ').trim();
      if (cmd === 'exit' || cmd === 'quit') {
        rl.close();
        return;
      } else if (cmd === 'help') {
        process.stdout.write(
          `${color.dim(
            '/model <id>  /provider <id>  /system <texto>  /strict  /esfuerzo <nivel>  /clear  /session  /exit'
          )}\n`
        );
      } else if (cmd === 'model') {
        if (arg) model = arg;
        process.stdout.write(color.dim(`modelo: ${model}\n`));
      } else if (cmd === 'provider') {
        if (arg) providerId = arg;
        process.stdout.write(color.dim(`proveedor: ${providerId}\n`));
      } else if (cmd === 'system') {
        if (arg) systemExtra = arg;
        process.stdout.write(color.dim(`system prompt (${buildPrompt().length} chars)\n`));
      } else if (cmd === 'strict' || cmd === 'estricto') {
        if (arg) strict = /^(on|si|sí|1|true)$/i.test(arg);
        else strict = !strict;
        store.setSetting('strictScope', strict);
        process.stdout.write(color.dim(`solo lo pedido: ${strict ? 'activado' : 'desactivado'}\n`));
      } else if (cmd === 'effort' || cmd === 'esfuerzo') {
        if (arg) {
          const level = normalizeEffort(arg);
          if (!level && !/^(auto|default)$/i.test(arg)) {
            process.stdout.write(color.red('nivel inválido: off | low | medium | high | max | auto\n'));
            rl.prompt();
            return;
          }
          effort = level;
          store.setSetting('activeEffort', level || null);
        }
        process.stdout.write(color.dim(`esfuerzo: ${effort || 'auto'}\n`));
      } else if (cmd === 'clear') {
        history = [];
        process.stdout.write(color.dim('historial limpiado\n'));
      } else if (cmd === 'session') {
        process.stdout.write(color.dim(`session ${sessionId}\n`));
      } else {
        process.stdout.write(color.red(`comando desconocido: /${cmd}\n`));
      }
      rl.prompt();
      return;
    }

    busy = true;
    const printer = createPrinter();
    process.stdout.write(color.magenta('assistant: '));
    try {
      const { newMessages } = await runTurn({
        providerId,
        model,
        baseUrl,
        apiKey,
        customProviders,
        systemPrompt: buildPrompt(),
        history,
        input: text,
        maxRounds,
        maxTokens: config.maxTokens,
        maxDurationMs: config.maxDurationMs,
        maxOutputTokens: config.maxOutputTokens,
        promptCaching: config.promptCaching === true,
        reasoningEffort: effort,
        tools: toolDefs,
        execute,
        onEvent: printer.onEvent,
      });
      printer.finish();
      history = history.concat(newMessages);
      store.addMessages(sessionId, newMessages);
      store.touchSession(sessionId, { provider: providerId, model });
    } catch (err) {
      process.stdout.write('\n');
      console.error(color.red(`Error: ${err.message}`));
    } finally {
      busy = false;
      rl.prompt();
    }
  });

  return new Promise((resolve) => {
    rl.on('close', () => {
      store.close();
      mcp?.close?.();
      process.stdout.write('\n');
      resolve(0);
    });
  });
}
