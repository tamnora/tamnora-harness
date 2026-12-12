import path from 'node:path';
import readline from 'node:readline';
import {
  loadConfig,
  loadInstructions,
  inspectInstructions,
  instructionWarning,
  Store,
  resolveMode,
  scopeDirective,
  normalizeEffort,
  normalizeObjective,
  runObjective,
  buildAttemptMessages,
  runCriterion,
  evaluatePermission,
} from '../lib/core.js';
import { parse, databasePath, num } from '../lib/util.js';
import { buildSystemPrompt, runTurn, createPrinter, resolveCliProvider } from '../lib/runtime.js';
import { createCliToolset } from '../lib/toolset.js';
import { color } from '../ui/color.js';

const OPTIONS = {
  provider: { type: 'string' },
  model: { type: 'string' },
  dir: { type: 'string' },
  'max-steps': { type: 'string' },
  mode: { type: 'string' },
  tools: { type: 'string' },
  'no-tools': { type: 'boolean' },
  strict: { type: 'boolean' },
  'no-strict': { type: 'boolean' },
  effort: { type: 'string' },
  yes: { type: 'boolean', short: 'y' },
  help: { type: 'boolean', short: 'h' },
};

export async function replCommand(argv) {
  const { values } = parse(argv, OPTIONS);
  if (values.help) {
    printHelp();
    return 0;
  }
  const cwd = values.dir ? path.resolve(values.dir) : process.cwd();
  const config = await loadConfig(cwd);

  const instructions = await loadInstructions(cwd, config.instructions);
  const instructionsReport = await inspectInstructions(cwd, config.instructions, {
    warn: config.instructionsWarn,
  });
  const instructionsNotice = instructionWarning(instructionsReport);
  if (instructionsNotice) console.error(color.yellow(`⚠ ${instructionsNotice}`));
  let systemExtra = '';
  let mcpBlock = '';
  const maxRounds = num(values['max-steps'], config.maxRounds);
  const store = new Store(databasePath());
  let strict = values.strict ? true : values['no-strict'] ? false : store.getSetting('strictScope') === true;
  let effort = normalizeEffort(values.effort ?? store.getSetting('activeEffort') ?? config.effort);
  const mode = resolveMode(values.mode || store.getSetting('activeMode') || 'agent');
  let toolset = null;
  const buildPrompt = () =>
    buildSystemPrompt(
      instructions,
      [systemExtra, mode.systemPrompt, mcpBlock, toolset?.skillsBlock?.(), scopeDirective(strict)]
        .filter(Boolean)
        .join('\n\n')
    );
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
  // Objetivo verificable de la sesion: se carga con /objetivo y /criterio, y si
  // esta completo cada turno se verifica (como `tamnora run --goal`).
  let objetivo = { goal: '', criterios: [] };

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

  const baseEnabled = values['no-tools']
    ? []
    : values.tools
      ? String(values.tools).split(',').map((s) => s.trim()).filter(Boolean)
      : Array.isArray(config.tools) && config.tools.length
        ? config.tools
        : undefined;
  const enabledFor = (m) =>
    m.tools ? (baseEnabled ? baseEnabled.filter((tool) => m.tools.includes(tool)) : m.tools) : baseEnabled;
  toolset = await createCliToolset({
    cwd,
    config,
    store,
    enabled: baseEnabled,
    permissions: config.permissions,
    yes: Boolean(values.yes),
    onAsk,
    writeExtensions: mode.writeExtensions,
  });
  // El modo recorta las tools locales y deja solo las de administracion que leen
  // (Plan, Voz). Voz ademas restringe write/edit por extension.
  await toolset.setEnabled(enabledFor(mode), { readOnly: Boolean(mode.tools), writeExtensions: mode.writeExtensions });
  mcpBlock = toolset.mcpBlock();
  process.stdout.write(
    color.dim(
      `Tamnora REPL · ${providerId}/${model}${mode.id !== 'agent' ? ` · modo ${mode.id}` : ''}${effort ? ` · esfuerzo ${effort}` : ''}\n`
    )
  );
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
            '/model <id>  /provider <id>  /system <texto>  /estricto  /esfuerzo <nivel>  /objetivo <texto>  /criterio <comando|url>  /clear  /session  /exit'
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
      } else if (cmd === 'estricto') {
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
      } else if (cmd === 'objetivo' || cmd === 'goal') {
        // Objetivo verificable para los turnos siguientes (ver /criterio).
        if (arg === '-' || arg === 'off') objetivo = { goal: '', criterios: [] };
        else if (arg) objetivo.goal = arg;
        if (!objetivo.goal) {
          process.stdout.write(color.dim('objetivo: (sin objetivo)\n'));
        } else {
          const lista = objetivo.criterios.length
            ? objetivo.criterios.map((c) => `  - ${c}`).join('\n')
            : '  (sin criterios todavía: agregá con /criterio)';
          process.stdout.write(color.dim(`objetivo: ${objetivo.goal}\ncriterios:\n${lista}\n`));
        }
      } else if (cmd === 'criterio' || cmd === 'criterion') {
        if (arg === '-' || arg === 'limpiar') objetivo.criterios = [];
        else if (arg) {
          // Una URL se verifica con GET; cualquier otra cosa se corre como comando.
          objetivo.criterios.push(arg);
        }
        if (!objetivo.criterios.length) process.stdout.write(color.dim('criterios: (ninguno)\n'));
        else process.stdout.write(color.dim(`criterios:\n${objetivo.criterios.map((c) => `  - ${c}`).join('\n')}\n`));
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
    // Un abort por turno: lo usan los criterios del objetivo para cortar si se
    // interrumpe (hoy el REPL no tiene Ctrl+C durante el turno, pero el signal
    // mantiene la misma forma que en el resto del harness).
    const turnAbort = new AbortController();
    process.stdout.write(color.magenta('assistant: '));
    try {
      // Objetivo completo = goal + al menos un criterio. Se normaliza aca para
      // reusar la misma validacion del server (URL -> GET, resto -> comando).
      const objetivoListo = objetivo.goal && objetivo.criterios.length
        ? normalizeObjective({
            goal: objetivo.goal,
            criteria: objetivo.criterios.map((c) => (/^https?:\/\//i.test(c) ? { url: c } : { run: c })),
          })
        : null;
      const turn = (extra = []) =>
        runTurn({
          providerId,
          model,
          baseUrl,
          apiKey,
          customProviders,
          systemPrompt: [buildPrompt(), ...extra.filter(Boolean)].join('\n\n'),
          history,
          input: text,
          maxRounds,
          maxTokens: config.maxTokens,
          maxDurationMs: config.maxDurationMs,
          maxOutputTokens: config.maxOutputTokens,
          promptCaching: config.promptCaching === true,
          reasoningEffort: effort,
          tools: toolset.definitions,
          execute: toolset.execute,
          onEvent: printer.onEvent,
        });

      let newMessages;
      if (objetivoListo) {
        const outcome = await runObjective({
          objective: objetivoListo,
          runAttempt: async ({ attempt, report }) => {
            const extra = buildAttemptMessages(objetivoListo, { attempt, report }).map((m) => m.content);
            const run = await turn(extra);
            newMessages = run.newMessages;
            return run.result;
          },
          verify: async ({ criteria }) => {
            const results = [];
            for (const criterion of criteria) {
              // Sin UI en el REPL: `ask` se deniega salvo --yes, igual que en run.
              const decision =
                criterion.kind === 'run' ? evaluatePermission('bash', { command: criterion.run }, config.permissions ?? {}) : 'allow';
              const allowed = decision === 'allow' || (decision === 'ask' && Boolean(values.yes));
              results.push(
                allowed
                  ? await runCriterion(criterion, { root: cwd, signal: turnAbort.signal })
                  : { error: 'permiso denegado para el comando del criterio', retryable: false }
              );
            }
            return results;
          },
          signal: turnAbort.signal,
          onEvent: (event) => {
            if (event.type === 'verify') {
              process.stderr.write(color.dim(`\n[verificación] ${event.ok ? 'cumplido' : 'falla'}\n`));
            }
          },
        });
        printer.finish();
        process.stdout.write(`\n${outcome.report}\n`);
      } else {
        const run = await turn();
        newMessages = run.newMessages;
        printer.finish();
      }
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
      toolset?.close?.();
      process.stdout.write('\n');
      resolve(0);
    });
  });
}

function printHelp() {
  console.log(`Uso: tamnora repl [opciones]

REPL de linea (prompt tamnora>). Comandos:
  /model <id>  /provider <id>  /system <texto>  /estricto  /esfuerzo <nivel>
  /clear  /session  /exit

Opciones:
  --provider <id>   Proveedor (por defecto: el activo)
  --model <id>      Modelo (por defecto: el activo)
  --dir <path>      Directorio del proyecto
  --mode <id>       Modo de agente: agent | autonomo | plan | voice
  --max-steps <n>   Techo de rondas de herramientas (0 = sin límite, default)
  --tools <lista>   Tools habilitadas (coma), ej. read,list,grep
  --no-tools        Deshabilitar todas las tools
  --strict          Hacer solo lo pedido (estricto)
  --no-strict       Desactivar el modo estricto
  --effort <nivel>  Esfuerzo de razonamiento: off | low | medium | high | max
  -y, --yes         Auto-aprobar tools con permiso "ask"`);
}
