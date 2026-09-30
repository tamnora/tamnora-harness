import { executeTool as defaultExecuteTool } from './tools.js';

export const MAX_TOOL_ROUNDS = 5;

/**
 * Provider-agnostic agent loop. Runs the model, executes any tool calls it
 * requests, feeds the results back, and repeats until the model answers
 * without tools (or `maxRounds` is reached).
 *
 * This module is intentionally free of React and browser APIs so it can run
 * headless (Node) as the core of an evaluation harness.
 *
 * @param {object} opts
 * @param {object} opts.provider - provider adapter (from lib/providers)
 * @param {object} opts.config - resolved provider config
 * @param {string} opts.model - model id
 * @param {object[]} opts.messages - full history, including the system message
 * @param {object[]} [opts.tools] - OpenAI-schema tool definitions
 * @param {Function} [opts.execute] - (name, args, context) => Promise<string>
 * @param {object} [opts.toolContext] - passed through to `execute`
 * @param {AbortSignal} [opts.signal]
 * @param {Function} [opts.onEvent] - streaming/lifecycle callback
 * @param {number} [opts.maxRounds]
 * @returns {Promise<{content:string, reasoning:string, toolCalls:object[], messages:object[], rounds:number, stopReason:string}>}
 */
export async function runAgent({
  provider,
  config,
  model,
  messages,
  tools = [],
  execute = defaultExecute,
  toolContext = {},
  signal,
  onEvent,
  maxRounds = MAX_TOOL_ROUNDS,
}) {
  const working = [...messages];

  for (let round = 1; round <= maxRounds; round++) {
    const result = await provider.streamChat(config, {
      model,
      messages: working,
      tools,
      signal,
      onEvent,
    });

    const calls = result.toolCalls ?? [];
    if (calls.length === 0) {
      return {
        content: result.content,
        reasoning: result.reasoning ?? '',
        toolCalls: [],
        messages: working,
        rounds: round,
        stopReason: 'end_turn',
      };
    }

    working.push({ role: 'assistant', content: result.content || null, tool_calls: calls });
    onEvent?.({ type: 'tool_round', round, toolCalls: calls, content: result.content });

    for (const call of calls) {
      const name = call.function?.name ?? call.name;
      const args = parseToolArguments(call);
      onEvent?.({ type: 'tool_call', id: call.id, name, args });

      let output;
      try {
        output = await execute(name, args, toolContext);
      } catch (err) {
        output = `Error ejecutando ${name}: ${err?.message ?? err}`;
      }

      onEvent?.({ type: 'tool_result', id: call.id, name, result: output });
      working.push({
        role: 'tool',
        tool_call_id: call.id,
        name,
        content: typeof output === 'string' ? output : JSON.stringify(output),
      });
    }
  }

  return {
    content: '',
    reasoning: '',
    toolCalls: [],
    messages: working,
    rounds: maxRounds,
    stopReason: 'max_rounds',
  };
}

function defaultExecute(name, args, context) {
  return defaultExecuteTool(
    name,
    args,
    context.webhookTools ?? [],
    context.userLocation ?? '',
    context.mcp ?? null
  );
}

/**
 * Parse tool-call arguments, which may arrive as an object (Ollama) or a
 * (possibly malformed) JSON string (OpenAI-compatible streams).
 */
export function parseToolArguments(call) {
  const raw = call.function?.arguments ?? call.arguments;
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return {};

  try {
    return JSON.parse(raw);
  } catch {
    try {
      const fixed = raw
        // eslint-disable-next-line no-control-regex -- limpia caracteres de control del stream
        .replace(/[\x00-\x1F\x7F]/g, '')
        .replace(/,\s*([}\]])/g, '$1');
      return JSON.parse(fixed);
    } catch {
      return {};
    }
  }
}
