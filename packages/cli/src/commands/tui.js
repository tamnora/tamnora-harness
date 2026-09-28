import path from 'node:path';
import { loadConfig, loadInstructions, Store, buildMcpRegistry } from '../lib/core.js';
import { parse, databasePath, num } from '../lib/util.js';
import { buildSystemPrompt, resolveCliProvider } from '../lib/runtime.js';
import { runTui } from '../tui/app.js';
import { color } from '../ui/color.js';

const OPTIONS = {
  provider: { type: 'string' },
  model: { type: 'string' },
  dir: { type: 'string' },
  'max-steps': { type: 'string' },
  system: { type: 'string' },
  tools: { type: 'string' },
  'no-tools': { type: 'boolean' },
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
  const store = new Store(databasePath(cwd));
  const { providerId, model, baseUrl, apiKey } = resolveCliProvider(store, config, {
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
  let mcp = null;
  if (Array.isArray(config.mcp) && config.mcp.length) {
    try {
      mcp = await buildMcpRegistry(config.mcp);
    } catch (err) {
      process.stderr.write(color.yellow(`MCP: ${err.message}\n`));
    }
  }

  const enabled = values['no-tools']
    ? []
    : values.tools
      ? String(values.tools).split(',').map((s) => s.trim()).filter(Boolean)
      : Array.isArray(config.tools) && config.tools.length
        ? config.tools
        : undefined;

  const sessionId = store.createSession({ title: 'Consola', provider: providerId, model, cwd });

  return runTui({
    providerId,
    model,
    baseUrl,
    apiKey,
    systemPrompt: buildSystemPrompt(instructions, values.system),
    maxRounds: num(values['max-steps'], config.maxRounds),
    toolOptions: {
      root: cwd,
      enabled,
      permissions: config.permissions,
      mcp,
      yes: Boolean(values.yes),
    },
    store,
    sessionId,
  });
}

function printHelp() {
  console.log(`Uso: tamnora [--model <id>] [opciones]

Consola full-screen (estilo opencode/codex). Atajos:
  enter      enviar        ↑ / ↓     historial
  ctrl+l     limpiar       ctrl+c    cancelar / salir
  /salir     salir         /limpiar  limpiar el buffer

Opciones:
  --provider <id>   Proveedor (por defecto: el activo)
  --model <id>      Modelo (por defecto: el activo)
  --dir <path>      Directorio del proyecto
  --max-steps <n>   Máximo de rondas de herramientas
  --tools <lista>   Tools habilitadas (coma)   --no-tools
  -y, --yes         Auto-aprobar tools con permiso "ask"`);
}
