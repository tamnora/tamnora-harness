import path from 'node:path';
import { loadConfig, loadInstructions, Store, resolveMode, scopeDirective, normalizeEffort } from '../lib/core.js';
import { parse, databasePath, num } from '../lib/util.js';
import { buildSystemPrompt, resolveCliProvider } from '../lib/runtime.js';
import { createCliToolset } from '../lib/toolset.js';
import { runTui } from '../tui/app.js';
import { color } from '../ui/color.js';

const OPTIONS = {
  provider: { type: 'string' },
  model: { type: 'string' },
  dir: { type: 'string' },
  'max-steps': { type: 'string' },
  mode: { type: 'string' },
  system: { type: 'string' },
  tools: { type: 'string' },
  'no-tools': { type: 'boolean' },
  strict: { type: 'boolean' },
  'no-strict': { type: 'boolean' },
  effort: { type: 'string' },
  yes: { type: 'boolean', short: 'y' },
  help: { type: 'boolean', short: 'h' },
};

export async function tuiCommand(argv) {
  const { values } = parse(argv, OPTIONS);
  if (values.help) {
    printHelp();
    return 0;
  }

  const cwd = values.dir ? path.resolve(values.dir) : process.cwd();
  const config = await loadConfig(cwd);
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
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.error(color.red('La consola requiere una terminal interactiva. Usá "tamnora repl" o "tamnora run".'));
    store.close();
    return 1;
  }

  const instructions = await loadInstructions(cwd, config.instructions);
  const baseEnabled = values['no-tools']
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
    enabled: baseEnabled,
    permissions: config.permissions,
    yes: Boolean(values.yes),
  });

  const mode = resolveMode(values.mode || store.getSetting('activeMode') || 'agent');
  let strict = values.strict ? true : values['no-strict'] ? false : store.getSetting('strictScope') === true;
  const effort = normalizeEffort(values.effort ?? store.getSetting('activeEffort') ?? config.effort);
  const enabledFor = (m) =>
    m.tools ? (baseEnabled ? baseEnabled.filter((tool) => m.tools.includes(tool)) : m.tools) : baseEnabled;
  // El modo inicial recorta las tools locales (y deja solo las de
  // administracion que leen, si el modo restringe el toolset).
  await toolset.setEnabled(enabledFor(mode), { readOnly: Boolean(mode.tools) });
  const promptFor = (m) =>
    buildSystemPrompt(
      instructions,
      [values.system, m.systemPrompt, toolset.mcpBlock(), toolset.skillsBlock(), scopeDirective(strict)]
        .filter(Boolean)
        .join('\n\n')
    );
  const modeContext = (id) => {
    const m = resolveMode(id);
    return {
      label: m.label,
      enabled: enabledFor(m),
      systemPrompt: promptFor(m),
      writeExtensions: m.writeExtensions,
      tools: m.tools ?? null,
    };
  };

  const sessionId = store.createSession({ title: 'Consola', provider: providerId, model, cwd });

  return runTui({
    providerId,
    model,
    baseUrl,
    apiKey,
    customProviders,
    modeId: mode.id,
    modeContext,
    onModeChange: (id) => store.setSetting('activeMode', id),
    strict,
    onStrictChange: (value) => {
      strict = value;
      store.setSetting('strictScope', value);
    },
    systemPrompt: promptFor(mode),
    maxRounds: num(values['max-steps'], config.maxRounds),
    maxTokens: config.maxTokens,
    maxDurationMs: config.maxDurationMs,
    maxOutputTokens: config.maxOutputTokens,
    promptCaching: config.promptCaching === true,
    reasoningEffort: effort,
    toolOptions: {
      root: cwd,
      enabled: enabledFor(mode),
      permissions: config.permissions,
      yes: Boolean(values.yes),
    },
    cliToolset: toolset,
    store,
    sessionId,
  });
}

function printHelp() {
  console.log(`Uso: tamnora [--model <id>] [opciones]

Consola full-screen (estilo opencode/codex). Atajos:
  enter      enviar        ↑ / ↓     historial
   ← → mover cursor  home/end  inicio / fin
   pgup/pgdn  scroll        ctrl+l    limpiar
   ctrl+.     alternar Plan / Build   /modo  /estricto  /salir  /limpiar

Opciones:
  --provider <id>   Proveedor (por defecto: el activo)
  --model <id>      Modelo (por defecto: el activo)
  --mode <id>       Modo de agente: agent | plan | voice
  --dir <path>      Directorio del proyecto
  --max-steps <n>   Techo de rondas de herramientas (0 = sin límite, default)
  --tools <lista>   Tools habilitadas (coma)   --no-tools
  --strict          Hacer solo lo pedido (estricto)   --no-strict
  --effort <nivel>  Esfuerzo de razonamiento: off | low | medium | high | max
  -y, --yes         Auto-aprobar tools con permiso "ask"`);
}
