import path from 'node:path';
import { loadConfig, buildMcpRegistry, mcpTransport } from '../lib/core.js';
import { parse } from '../lib/util.js';
import { color } from '../ui/color.js';

const OPTIONS = {
  dir: { type: 'string' },
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

export async function mcpCommand(argv) {
  const { values } = parse(argv, OPTIONS);
  if (values.help) {
    printHelp();
    return 0;
  }

  const cwd = values.dir ? path.resolve(values.dir) : process.cwd();
  const config = await loadConfig(cwd);
  const servers = Array.isArray(config.mcp) ? config.mcp : [];

  if (!servers.length) {
    if (values.json) process.stdout.write(`${JSON.stringify({ servers: [] }, null, 2)}\n`);
    else process.stdout.write(color.dim('No hay servidores MCP configurados en tamnora.json.\n'));
    return 0;
  }

  const registry = await buildMcpRegistry(servers);

  if (values.json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          servers: servers.map((server) => {
            const session = registry.sessions.find((s) => s.server.id === server.id);
            return {
              id: server.id,
              name: server.name,
              transport: safeTransport(server),
              tools: (session?.tools ?? []).map((t) => t.name),
              resources: (session?.resources ?? []).map((r) => r.uri),
              prompts: (session?.prompts ?? []).map((p) => p.name),
              error: registry.errors.find((e) => e.server.id === server.id)?.error,
            };
          }),
        },
        null,
        2
      )}\n`
    );
    registry.close();
    return 0;
  }

  let failed = false;
  for (const server of servers) {
    const transport = safeTransport(server);
    const session = registry.sessions.find((s) => s.server.id === server.id);
    const error = registry.errors.find((e) => e.server.id === server.id)?.error;
    const label = `${server.id}${server.name ? ` (${server.name})` : ''}`;

    if (error) {
      failed = true;
      process.stdout.write(`${color.red('✗')} ${label} ${color.dim(`[${transport}]`)}\n`);
      process.stdout.write(`  ${color.red(error)}\n`);
      continue;
    }
    process.stdout.write(`${color.green('✓')} ${label} ${color.dim(`[${transport}]`)}\n`);
    for (const tool of session?.tools ?? []) {
      process.stdout.write(`  ${color.cyan(tool.name)}${tool.description ? color.dim(` — ${tool.description}`) : ''}\n`);
    }
    for (const resource of session?.resources ?? []) {
      process.stdout.write(`  ${color.dim('resource')} ${resource.uri}${resource.name ? color.dim(` (${resource.name})`) : ''}\n`);
    }
    for (const prompt of session?.prompts ?? []) {
      process.stdout.write(`  ${color.dim('prompt')} ${prompt.name}\n`);
    }
  }

  registry.close();
  return failed ? 1 : 0;
}

function safeTransport(server) {
  try {
    return mcpTransport(server);
  } catch {
    return '?';
  }
}

function printHelp() {
  console.log(`Uso: tamnora mcp [opciones]

Conecta a los servidores MCP de tamnora.json y lista sus herramientas.

Opciones:
  --dir <path>   Directorio del proyecto (tamnora.json)
  --json         Salida JSON`);
}
