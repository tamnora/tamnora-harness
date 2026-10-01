import { withRetry, isRetryableError } from '../providers/resilience.js';
import { trimContext, estimateTokens } from './context.js';

export const MAX_TOOL_ROUNDS = 8;

/**
 * Provider-agnostic agent loop. Runs the model, executes any tool calls it
 * requests, feeds the results back, and repeats until the model answers
 * without tools (or `maxRounds` is reached).
 *
 * Free of React and browser APIs so it can run headless in Node.
 *
 * @param {object} opts
 * @param {object} opts.provider - provider adapter (from core/providers)
 * @param {object} opts.config - resolved provider config
 * @param {string} opts.model - model id
 * @param {object[]} opts.messages - full history (including the system message)
 * @param {object[]} [opts.tools] - OpenAI-schema tool definitions
 * @param {Function} [opts.execute] - (name, args, context) => Promise<string>
 * @param {object} [opts.toolContext] - passed through to `execute`
 * @param {AbortSignal} [opts.signal]
 * @param {Function} [opts.onEvent] - streaming/lifecycle callback
 * @param {number} [opts.maxRounds]
 * @param {number} [opts.stallWarnMs] - warn once if the model emits nothing for
 *   this long (0 disables; default 90000)
 * @param {number} [opts.retries] - reintentos por ronda ante error transitorio
 *   (default 2; solo si la ronda no emitio contenido todavia)
 * @param {number} [opts.retryDelayMs] - base del backoff (default 500)
 * @returns {Promise<{content, reasoning, toolCalls, messages, rounds, stopReason, usage}>}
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
  stallWarnMs = 90000,
  retries = 2,
  retryDelayMs = 500,
  contextTokens = 0,
}) {
  const working = [...messages];
  let usageTotal = null;

  for (let round = 1; round <= maxRounds; round++) {
    if (signal?.aborted) {
      return {
        content: '',
        reasoning: '',
        toolCalls: [],
        messages: working,
        rounds: Math.max(0, round - 1),
        stopReason: 'aborted',
        usage: usageTotal,
      };
    }

    const stall = createStallGuard(onEvent, stallWarnMs);
    let emitted = false;

    // Presupuesto de contexto: el recorte va sobre una copia; `working` sigue
    // completo para persistir el historial con indices estables.
    let contextMessages = working;
    if (contextTokens > 0) {
      const trimmedResult = trimContext(working, { maxTokens: contextTokens });
      contextMessages = trimmedResult.messages;
      if (trimmedResult.trimmed || trimmedResult.dropped) {
        onEvent?.({
          type: 'trim',
          trimmed: trimmedResult.trimmed,
          dropped: trimmedResult.dropped,
          tokens: estimateTokens(contextMessages),
        });
      }
    }

    let result;
    try {
      result = await withRetry(
        (attempt) => {
          if (attempt > 0) emitted = false;
          return provider.streamChat(config, {
            model,
            messages: contextMessages,
            tools,
            signal,
            onEvent: (event) => {
              if (event && (event.type === 'reasoning' || event.type === 'tool_calls')) emitted = true;
              if (event?.type === 'text' && event.delta) emitted = true;
              stall.onEvent(event);
            },
          });
        },
        {
          retries,
          baseDelayMs: retryDelayMs,
          signal,
          shouldRetry: (err) => !emitted && isRetryableError(err),
          onRetry: (attempt, delay, err) =>
            onEvent?.({ type: 'retry', attempt, delayMs: Math.round(delay), message: err?.message ?? String(err) }),
        }
      );
    } finally {
      stall.dispose();
    }

    const roundUsage = result.usage ?? null;
    if (roundUsage) {
      usageTotal = {
        prompt_tokens: (usageTotal?.prompt_tokens ?? 0) + roundUsage.prompt_tokens,
        completion_tokens: (usageTotal?.completion_tokens ?? 0) + roundUsage.completion_tokens,
        total_tokens: (usageTotal?.total_tokens ?? 0) + roundUsage.total_tokens,
        // last round = current context footprint (for context meters)
        last_prompt_tokens: roundUsage.prompt_tokens,
        last_completion_tokens: roundUsage.completion_tokens,
      };
    }
    const tokens = roundUsage
      ? { tokens_in: roundUsage.prompt_tokens, tokens_out: roundUsage.completion_tokens }
      : {};

    const calls = result.toolCalls ?? [];
    if (calls.length === 0) {
      working.push({ role: 'assistant', content: result.content ?? '', ...tokens });
      return {
        content: result.content,
        reasoning: result.reasoning ?? '',
        toolCalls: [],
        messages: working,
        rounds: round,
        stopReason: 'end_turn',
        usage: usageTotal,
      };
    }

    working.push({ role: 'assistant', content: result.content || null, tool_calls: calls, ...tokens });
    onEvent?.({ type: 'tool_round', round, toolCalls: calls, content: result.content });

    for (let index = 0; index < calls.length; index++) {
      const call = calls[index];
      const name = call.function?.name ?? call.name;

      // Cancelacion entre tools: rellena los tool_calls pendientes para que el
      // historial quede consistente y corta.
      if (signal?.aborted) {
        for (let rest = index; rest < calls.length; rest++) {
          const pending = calls[rest];
          working.push({
            role: 'tool',
            tool_call_id: pending.id,
            name: pending.function?.name ?? pending.name,
            content: 'Cancelado por el usuario.',
          });
        }
        return {
          content: result.content ?? '',
          reasoning: result.reasoning ?? '',
          toolCalls: calls,
          messages: working,
          rounds: round,
          stopReason: 'aborted',
          usage: usageTotal,
        };
      }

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
    usage: usageTotal,
  };
}

/**
 * Emit a single warning event when the model emits nothing for `stallWarnMs`
 * during one stream (openbridge's stall watchdog port). Any provider event
 * resets the window; the guard is scoped to a single streamChat call so long
 * tool executions do not trigger false alarms.
 */
function createStallGuard(onEvent, stallWarnMs) {
  if (!onEvent || !(stallWarnMs > 0)) return { onEvent: onEvent ?? (() => {}), dispose() {} };

  let lastActivity = Date.now();
  let warned = false;
  const timer = setInterval(() => {
    if (warned || Date.now() - lastActivity < stallWarnMs) return;
    warned = true;
    onEvent({ type: 'stall', seconds: Math.max(1, Math.round(stallWarnMs / 1000)) });
  }, Math.min(stallWarnMs, 15000));
  timer.unref?.();

  return {
    onEvent(event) {
      lastActivity = Date.now();
      onEvent(event);
    },
    dispose() {
      clearInterval(timer);
    },
  };
}

async function defaultExecute(name) {
  return `Error: la herramienta "${name}" no está disponible todavía (se agrega en la Fase 1).`;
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
