import { resolveProviderRuntime } from './providers/index.js';
import { runAgent } from './agent.js';
import { BUILT_IN_TOOLS } from './tools.js';
import { buildMcpRegistry } from './mcp.js';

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

function selectTools(spec) {
  if (spec === true) return BUILT_IN_TOOLS.map((t) => t.definition);
  if (Array.isArray(spec)) {
    return BUILT_IN_TOOLS.filter((t) => spec.includes(t.id)).map((t) => t.definition);
  }
  return [];
}

/**
 * Run a single evaluation task headlessly. The task is a plain object so it
 * can come from a JSON file (CLI) or a test runner.
 *
 * @param {object} task
 * @param {string} [task.provider] - 'openrouter' | 'openai-compatible' | 'ollama'
 * @param {string} [task.model]
 * @param {string} [task.input] - the user prompt
 * @param {string} [task.systemPrompt]
 * @param {boolean|string[]} [task.tools]
 * @param {object[]} [task.mcpServers]
 * @param {number} [task.maxRounds]
 * @param {object} [opts]
 * @param {Record<string,string>} [opts.env] - environment for `env:VAR` keys
 * @param {Function} [opts.onEvent]
 * @param {AbortSignal} [opts.signal]
 */
export async function runTask(task, { env = {}, onEvent, signal } = {}) {
  const { provider, config } = resolveProviderRuntime({
    providerId: task.provider,
    apiKey: resolveApiKey(task.apiKey, env),
    baseUrl: task.baseUrl,
  });

  let tools = selectTools(task.tools);
  let mcp = null;
  if (task.mcpServers?.length) {
    mcp = await buildMcpRegistry(task.mcpServers, { signal });
    tools = [...tools, ...mcp.definitions];
  }

  const messages = [];
  if (task.systemPrompt) messages.push({ role: 'system', content: task.systemPrompt });
  messages.push({ role: 'user', content: task.input });

  const result = await runAgent({
    provider,
    config,
    model: task.model,
    messages,
    tools,
    toolContext: { userLocation: task.userLocation ?? '', mcp },
    maxRounds: task.maxRounds,
    onEvent,
    signal,
  });

  return { ...result, provider: provider.id, model: task.model };
}
