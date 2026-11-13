import { withRetry, isRetryableError } from '../providers/resilience.js';
import { redactSecrets, redactDeep } from '../redact.js';
import { trimContext, estimateTokens } from './context.js';

// 0 = sin limite de rondas: el loop sigue hasta que el modelo deja de pedir
// herramientas. Los frenos reales son el guard de no-progreso y, opcionalmente,
// los presupuestos `maxTokens` / `maxDurationMs`.
export const MAX_TOOL_ROUNDS = 0;

/** Rondas seguidas sin ninguna llamada nueva antes de cortar (guard de loop). */
const NO_PROGRESS_LIMIT = 2;

export const WRAP_UP_PROMPT =
  'Se agotó el presupuesto de esta ejecución. No pidas más herramientas: resumí brevemente lo que hiciste, lo que quedó pendiente y respondé al usuario con lo que tengas.';

const NO_PROGRESS_MESSAGE =
  'No repitas la misma herramienta con los mismos argumentos: no produce cambios. Usá el resultado anterior o probá otra estrategia.';

// Cuando el modelo se queda sin llamadas nuevas, en vez de cortar de una, se
// le recuerda que puede conseguir herramientas nuevas (y que responda).
const NO_PROGRESS_HINT =
  'No avanzaste: no pediste ninguna herramienta nueva. Si te falta una capacidad, pedila o instalala (si el harness lo permite) antes de rendirte; si ya no podés avanzar, respondé al usuario con lo que tengas.';

/**
 * Provider-agnostic agent loop. Runs the model, executes any tool calls it
 * requests, feeds the results back, and repeats until the model answers
 * without tools (or a limit/budget stops it).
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
 * @param {number} [opts.maxRounds] - techo de seguridad de rondas (0 = sin limite)
 * @param {number} [opts.maxTokens] - presupuesto de tokens totales (0 = sin limite)
 * @param {number} [opts.maxDurationMs] - presupuesto de tiempo (0 = sin limite)
 * @param {number} [opts.repeatLimit] - veces que una misma llamada puede repetirse (0 = desactivado)
 * @param {boolean} [opts.wrapUp] - ronda final sin tools para resumir si se cortó
 * @param {number} [opts.stallWarnMs] - warn once if the model emits nothing for
 *   this long (0 disables; default 90000)
 * @param {number} [opts.retries] - reintentos por ronda ante error transitorio
 *   (default 2; solo si la ronda no emitio contenido todavia)
 * @param {number} [opts.retryDelayMs] - base del backoff (default 500)
 * @returns {Promise<{content, reasoning, toolCalls, messages, rounds, stopReason, usage, wrappedUp}>}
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
  maxTokens = 0,
  maxDurationMs = 0,
  maxOutputTokens = 0,
  promptCaching = false,
  reasoningEffort = '',
  repeatLimit = 3,
  wrapUp = true,
  stallWarnMs = 90000,
  retries = 2,
  retryDelayMs = 500,
  contextTokens = 0,
  onLifecycle,
  redactExtra = [],
}) {
  const working = [...messages];
  // Mensajes efimeros (p. ej. reglas por path inyectadas en runtime): entran al
  // contexto de las proximas rondas pero NO se persisten en el historial.
  const transient = [];
  const emitLifecycle = (type, payload) => {
    if (!onLifecycle) return undefined;
    try {
      return onLifecycle({ type, ...payload });
    } catch {
      return undefined;
    }
  };
  emitLifecycle('run.start', { model });
  let usageTotal = null;
  const startedAt = Date.now();
  const fingerprints = new Map();
  const unlimited = !(maxRounds > 0);
  let noProgressStreak = 0;
  let hinted = false;
  let roundsRun = 0;
  let stopReason = 'max_rounds';
  let content = '';

  const accumulateUsage = (roundUsage) => {
    if (!roundUsage) return {};
    usageTotal = {
      prompt_tokens: (usageTotal?.prompt_tokens ?? 0) + roundUsage.prompt_tokens,
      completion_tokens: (usageTotal?.completion_tokens ?? 0) + roundUsage.completion_tokens,
      total_tokens: (usageTotal?.total_tokens ?? 0) + roundUsage.total_tokens,
      // last round = current context footprint (for context meters)
      last_prompt_tokens: roundUsage.prompt_tokens,
      last_completion_tokens: roundUsage.completion_tokens,
    };
    return { tokens_in: roundUsage.prompt_tokens, tokens_out: roundUsage.completion_tokens };
  };

  const budgetExceeded = () => {
    if (maxDurationMs > 0 && Date.now() - startedAt >= maxDurationMs) return 'duration';
    if (maxTokens > 0 && (usageTotal?.total_tokens ?? 0) >= maxTokens) return 'tokens';
    return null;
  };

  while (unlimited || roundsRun < maxRounds) {
    roundsRun++;
    if (signal?.aborted) {
      stopReason = 'aborted';
      break;
    }

    const stall = createStallGuard(onEvent, stallWarnMs);
    let emitted = false;

    // Presupuesto de contexto: el recorte va sobre una copia; `working` sigue
    // completo para persistir el historial con indices estables.
    let contextMessages = transient.length ? [...working, ...transient] : working;
    if (contextTokens > 0) {
      const trimmedResult = trimContext(contextMessages, { maxTokens: contextTokens });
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
            maxOutputTokens,
            promptCaching,
            reasoningEffort,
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

    const tokens = accumulateUsage(result.usage ?? null);
    // Uso de la ronda para el medidor de contexto en vivo (last_prompt_tokens
    // es el tamano real de contexto de esta ronda).
    if (result.usage) onEvent?.({ type: 'usage', usage: { ...usageTotal } });

    const calls = result.toolCalls ?? [];
    if (calls.length === 0) {
      content = result.content ?? '';
      working.push({ role: 'assistant', content, ...tokens });
      stopReason = 'end_turn';
      break;
    }

    working.push({ role: 'assistant', content: result.content || null, tool_calls: calls, ...tokens });
    onEvent?.({ type: 'tool_round', round: roundsRun, toolCalls: calls, content: result.content });

    let newCalls = 0;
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
        emitLifecycle('run.end', { stopReason: 'aborted', usage: usageTotal });
        return {
          content: result.content ?? '',
          reasoning: result.reasoning ?? '',
          toolCalls: calls,
          messages: working,
          rounds: roundsRun,
          stopReason: 'aborted',
          usage: usageTotal,
          wrappedUp: false,
        };
      }

      const args = parseToolArguments(call);
      onEvent?.({ type: 'tool_call', id: call.id, name, args });

      const fingerprint = `${name}\u0000${stableStringify(args)}`;
      const seen = (fingerprints.get(fingerprint) ?? 0) + 1;
      fingerprints.set(fingerprint, seen);

      let output;
      if (repeatLimit > 0 && seen > repeatLimit) {
        // Llamada identica repetida: no re-ejecutar, avisar al modelo.
        onEvent?.({ type: 'repeat', name, count: seen });
        output = NO_PROGRESS_MESSAGE;
      } else {
        newCalls++;
        await emitLifecycle('tool.before', { id: call.id, name, args });
        try {
          output = await execute(name, args, toolContext);
        } catch (err) {
          output = `Error ejecutando ${name}: ${err?.message ?? err}`;
        }
      }

      const normalized = normalizeToolOutput(output, { extra: redactExtra });
      onEvent?.({
        type: 'tool_result',
        id: call.id,
        name,
        result: normalized.content,
        meta: normalized.meta,
      });
      working.push({
        role: 'tool',
        tool_call_id: call.id,
        name,
        content: normalized.content,
      });

      if (!(repeatLimit > 0 && seen > repeatLimit)) {
        const after = await emitLifecycle('tool.after', { id: call.id, name, args, result: output });
        const inject = after && typeof after === 'object' ? after.inject : undefined;
        if (typeof inject === 'string' && inject.trim()) {
          transient.push({ role: 'system', content: inject });
          if (transient.length > 6) transient.shift();
        }
      }
    }

    noProgressStreak = newCalls === 0 ? noProgressStreak + 1 : 0;
    if (budgetExceeded()) {
      stopReason = 'budget';
      break;
    }
    if (noProgressStreak >= NO_PROGRESS_LIMIT) {
      // Una ronda mas con la pista: si el modelo no avanza, recien ahi se corta.
      if (!hinted) {
        hinted = true;
        transient.push({ role: 'system', content: NO_PROGRESS_HINT });
        continue;
      }
      stopReason = 'no_progress';
      break;
    }
  }

  let wrappedUp = false;
  if (wrapUp && (stopReason === 'max_rounds' || stopReason === 'no_progress' || stopReason === 'budget')) {
    const wrap = await runFinalAnswer({ provider, config, model, working, signal, onEvent, maxRetries: retries, retryDelayMs, maxOutputTokens, promptCaching, reasoningEffort });
    if (wrap.usage) accumulateUsage(wrap.usage);
    if (wrap.content) {
      working.push({ role: 'assistant', content: wrap.content, tokens_in: wrap.usage?.prompt_tokens, tokens_out: wrap.usage?.completion_tokens });
      content = wrap.content;
      wrappedUp = true;
    }
  }

  emitLifecycle('run.end', { stopReason, usage: usageTotal });
  return {
    content,
    reasoning: '',
    toolCalls: [],
    messages: working,
    rounds: roundsRun,
    stopReason,
    usage: usageTotal,
    wrappedUp,
  };
}

/** Ronda final con tools deshabilitadas para forzar un cierre con texto. */
async function runFinalAnswer({ provider, config, model, working, signal, onEvent, maxRetries, retryDelayMs, maxOutputTokens, promptCaching, reasoningEffort }) {
  try {
    const result = await withRetry(
      () =>
        provider.streamChat(config, {
          model,
          messages: [...working, { role: 'system', content: WRAP_UP_PROMPT }],
          tools: [],
          signal,
          maxOutputTokens,
          promptCaching,
          reasoningEffort,
          onEvent,
        }),
      { retries: maxRetries, baseDelayMs: retryDelayMs, signal }
    );
    return { content: result?.content ?? '', usage: result?.usage ?? null };
  } catch {
    return { content: '', usage: null };
  }
}

/** JSON estable (claves ordenadas) para huellar argumentos. */
function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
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

/**
 * Normaliza el resultado de un tool a `{ content, meta }`. Un executor puede
 * devolver un string (lo normal) o `{ content, meta }` cuando necesita mandar
 * metadata al cliente sin ensuciar lo que ve el modelo (p. ej. una captura).
 * El contenido va redactado (`redactSecrets`): un tool result que pegue una
 * API key no puede llegar al historial, la UI ni los canales.
 */
export function normalizeToolOutput(output, opts = {}) {
  if (typeof output === 'string') return { content: redactSecrets(output, opts) };
  if (output && typeof output === 'object' && typeof output.content === 'string') {
    return { content: redactSecrets(output.content, opts), meta: redactDeep(output.meta, opts) };
  }
  if (output == null) return { content: '' };
  return { content: redactSecrets(JSON.stringify(output), opts) };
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
