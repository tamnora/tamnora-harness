import { resolveProviderRuntime } from '../providers/index.js';
import { runAgent } from '../agent/runAgent.js';
import { buildMcpRegistry } from '../mcp/index.js';

/**
 * Resolve `env:VAR` references in a task's apiKey field.
 * @param {string} value
 * @param {Record<string,string>} env
 */
export function resolveApiKey(value, env = {}) {
  if (typeof value === 'string' && value.startsWith('env:')) {
    return env[value.slice(4)] ?? '';
  }
  return value ?? '';
}

/**
 * Run a single evaluation task headlessly.
 *
 * @param {object} task
 * @param {string} [task.provider]
 * @param {string} [task.model]
 * @param {string} [task.input]
 * @param {string} [task.systemPrompt]
 * @param {object[]} [task.tools] - explicit OpenAI-schema tool definitions
 * @param {object[]} [task.mcpServers]
 * @param {number} [task.maxRounds]
 * @param {object} [opts]
 * @param {Record<string,string>} [opts.env]
 * @param {Function} [opts.onEvent]
 * @param {AbortSignal} [opts.signal]
 * @param {Function} [opts.execute] - tool executor
 */
export async function runTask(task, { env = {}, onEvent, signal, execute } = {}) {
  const { provider, config } = resolveProviderRuntime({
    providerId: task.provider,
    apiKey: resolveApiKey(task.apiKey, env),
    baseUrl: task.baseUrl,
    customProviders: task.customProviders ?? [],
  });

  let tools = Array.isArray(task.tools) && task.tools[0]?.type === 'function' ? [...task.tools] : [];
  let mcp = null;
  if (task.mcpServers?.length) {
    mcp = await buildMcpRegistry(task.mcpServers, { signal });
    tools = [...tools, ...mcp.definitions];
  }

  const messages = [];
  if (task.systemPrompt) messages.push({ role: 'system', content: task.systemPrompt });
  messages.push({ role: 'user', content: task.input });

  try {
    const result = await runAgent({
      provider,
      config,
      model: task.model,
      messages,
      tools,
      execute,
      toolContext: { ...(task.toolContext ?? {}), mcp },
      maxRounds: task.maxRounds,
      onEvent,
      signal,
    });

    return { ...result, provider: provider.id, model: task.model };
  } finally {
    mcp?.close?.();
  }
}
