// Shared streaming parsers for provider adapters.
//
// OpenAI-compatible providers (OpenRouter, OpenAI, Groq, Ollama's /v1,
// llama.cpp server, vLLM, ...) speak SSE with `choices[0].delta`.
// Ollama's native endpoint speaks NDJSON with `message` objects.

/**
 * Extract a readable message from an error payload that may arrive as a plain
 * string or as an object (`message`, `data.message`, serialized `data`).
 * (openbridge-style tolerance: errors come in many shapes per provider.)
 */
function abortError() {
  return new DOMException('Aborted', 'AbortError');
}

/**
 * `reader.read()` abortable. Aunque `fetch` deberia cancelar el body al abortar,
 * no todos los runtimes lo hacen de forma inmediata; esto garantiza que el
 * stream se corte apenas el usuario detiene el run.
 */
function readChunk(reader, signal) {
  if (!signal) return reader.read();
  if (signal.aborted) {
    reader.cancel().catch(() => {});
    return Promise.reject(abortError());
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      reader.cancel().catch(() => {});
      reject(abortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    reader.read().then(
      (result) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve(result);
      },
      (error) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(error);
      }
    );
  });
}

export function providerErrorMessage(payload) {
  const err = typeof payload === 'string' ? payload : (payload?.error ?? payload);
  if (typeof err === 'string' && err) return err;
  if (err && typeof err === 'object') {
    if (typeof err.message === 'string' && err.message) return err.message;
    const data = err.data;
    if (data && typeof data.message === 'string' && data.message) return data.message;
    if (data && typeof data === 'object' && Object.keys(data).length) {
      try {
        return JSON.stringify(data);
      } catch {
        // fall through
      }
    }
  }
  if (typeof payload?.message === 'string' && payload.message) return payload.message;
  if (err && typeof err === 'object' && Object.keys(err).length) {
    try {
      return JSON.stringify(err);
    } catch {
      // fall through
    }
  }
  return 'error';
}

/**
 * Parse an OpenAI-compatible SSE stream.
 * @returns {Promise<{content:string, reasoning:string, toolCalls:object[], usage:object|null}>}
 */
export async function readOpenAISSE(response, { onEvent, signal } = {}) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let partial = '';
  let content = '';
  let reasoning = '';
  const toolCalls = [];
  let serverError = null;
  let usage = null;
  // Algunos modelos abren y cierran el stream antes de mandar `usage`; guardamos
  // el ultimo que hayamos visto (puede llegar en un frame sin `choices`).
  const think = createThinkSplitter({
    onText(piece) {
      content += piece;
      onEvent?.({ type: 'text', delta: piece, full: content });
    },
    onReasoning(piece) {
      reasoning += piece;
      onEvent?.({ type: 'reasoning', delta: piece, full: reasoning });
    },
  });

  while (true) {
    const { done, value } = await readChunk(reader, signal);
    if (done) break;
    partial += decoder.decode(value, { stream: true });
    const lines = partial.split('\n');
    partial = lines.pop();

    for (const line of lines) {
      const trimmed = line.replace(/^data: /, '').trim();
      if (!trimmed || trimmed === '[DONE]') continue;
      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (parsed.error) {
        serverError = providerErrorMessage(parsed);
        continue;
      }
      if (parsed.usage) usage = normalizeUsage(parsed.usage);
      const delta = parsed.choices?.[0]?.delta;
      if (!delta) continue;

      // DeepSeek y MiniMax (con `reasoning_split`) mandan el pensamiento en
      // `reasoning_content`; OpenRouter/OpenAI usan `reasoning`.
      const reasoningDelta = delta.reasoning ?? delta.reasoning_content;
      if (reasoningDelta) {
        reasoning += reasoningDelta;
        onEvent?.({ type: 'reasoning', delta: reasoningDelta, full: reasoning });
      }
      if (delta.content) think.feed(delta.content);
      if (delta.tool_calls) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index ?? 0;
          if (!toolCalls[idx]) {
            toolCalls[idx] = {
              id: tc.id,
              type: tc.type ?? 'function',
              function: { name: '', arguments: '' },
            };
          }
          if (tc.id) toolCalls[idx].id = tc.id;
          if (tc.function?.name) toolCalls[idx].function.name += tc.function.name;
          if (tc.function?.arguments) toolCalls[idx].function.arguments += tc.function.arguments;
        }
        onEvent?.({ type: 'tool_calls', toolCalls: toolCalls.filter(Boolean) });
      }
    }
  }

  if (serverError) throw new Error(serverError);
  think.flush();
  return finalize({ content, reasoning, toolCalls, usage });
}

const THINK_OPEN = '<think>';
const THINK_CLOSE = '</think>';

/**
 * MiniMax (sin `reasoning_split`) y otros modelos sin un campo de razonamiento
 * mandan el pensamiento dentro del propio `content`, envuelto en
 * `<think>…</think>`. Este separador incremental lo mueve a `reasoning`,
 * tolerando que la etiqueta venga partida entre fragmentos del stream.
 */
function createThinkSplitter({ onText, onReasoning }) {
  let mode = 'start';
  let pending = '';
  const emitText = (text) => text && onText(text);
  const emitReasoning = (text) => text && onReasoning(text);

  return {
    feed(chunk) {
      if (!chunk) return;
      pending += chunk;
      for (;;) {
        if (mode === 'content') {
          emitText(pending);
          pending = '';
          return;
        }
        if (mode === 'start') {
          if (pending.startsWith(THINK_OPEN)) {
            pending = pending.slice(THINK_OPEN.length);
            mode = 'thinking';
            continue;
          }
          // Mientras sea un prefijo de la etiqueta, puede ser el inicio: esperar.
          if (THINK_OPEN.startsWith(pending)) return;
          mode = 'content';
          continue;
        }
        const idx = pending.indexOf(THINK_CLOSE);
        if (idx !== -1) {
          emitReasoning(pending.slice(0, idx));
          pending = pending.slice(idx + THINK_CLOSE.length);
          mode = 'content';
          continue;
        }
        // Conservamos el posible cierre partido al final.
        const keep = THINK_CLOSE.length - 1;
        if (pending.length > keep) {
          emitReasoning(pending.slice(0, pending.length - keep));
          pending = pending.slice(-keep);
        }
        return;
      }
    },
    flush() {
      if (!pending) return;
      if (mode === 'thinking') emitReasoning(pending);
      else emitText(pending);
      pending = '';
    },
  };
}

/**
 * Parse Ollama's native NDJSON stream (`/api/chat`).
 * @returns {Promise<{content:string, reasoning:string, toolCalls:object[], usage:object|null}>}
 */
export async function readNDJSON(response, { onEvent, signal } = {}) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let partial = '';
  let content = '';
  let reasoning = '';
  const toolCalls = [];
  let serverError = null;
  let usage = null;

  const handleLine = (line) => {
    if (!line.trim()) return;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    if (parsed.error) {
      serverError = providerErrorMessage(parsed);
      return;
    }
    if (parsed.prompt_eval_count != null || parsed.eval_count != null) {
      usage = normalizeUsage({
        prompt_tokens: parsed.prompt_eval_count,
        completion_tokens: parsed.eval_count,
      });
    }
    const message = parsed.message;
    if (!message) return;

    if (message.content) {
      content += message.content;
      onEvent?.({ type: 'text', delta: message.content, full: content });
    }
    const reasoningDelta = message.thinking ?? message.reasoning;
    if (reasoningDelta) {
      reasoning += reasoningDelta;
      onEvent?.({ type: 'reasoning', delta: reasoningDelta, full: reasoning });
    }
    if (Array.isArray(message.tool_calls)) {
      message.tool_calls.forEach((tc, i) => toolCalls.push(normalizeOllamaToolCall(tc, i)));
      onEvent?.({ type: 'tool_calls', toolCalls });
    }
  };

  while (true) {
    const { done, value } = await readChunk(reader, signal);
    if (done) break;
    partial += decoder.decode(value, { stream: true });
    const lines = partial.split('\n');
    partial = lines.pop();
    for (const line of lines) handleLine(line);
  }
  if (partial.trim()) handleLine(partial);

  if (serverError) throw new Error(serverError);
  return finalize({ content, reasoning, toolCalls, usage });
}

function normalizeOllamaToolCall(tc, index) {
  const name = tc.function?.name ?? tc.name ?? '';
  const rawArgs = tc.function?.arguments ?? tc.arguments ?? {};
  const args = typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs);
  return {
    id: tc.id ?? `ollama_call_${index ?? 0}_${name}`,
    type: 'function',
    function: { name, arguments: args },
  };
}

/** Normalize provider usage payloads to `{prompt_tokens, completion_tokens, total_tokens}`. */
export function normalizeUsage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const prompt = Number(raw.prompt_tokens ?? raw.prompt_eval_count ?? 0) || 0;
  const completion = Number(raw.completion_tokens ?? raw.eval_count ?? 0) || 0;
  const total = Number(raw.total_tokens ?? 0) || prompt + completion;
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: total };
}

function finalize({ content, reasoning, toolCalls, usage }) {
  const calls = toolCalls.filter(Boolean);
  // Some reasoning models respond only through `reasoning` and close with
  // empty content; use it as a fallback to avoid false "empty response" errors.
  if (!content && reasoning.trim()) content = reasoning.trim();
  if (!content && calls.length === 0) {
    throw new Error('La respuesta del modelo llegó vacía.');
  }
  return { content, reasoning, toolCalls: calls, usage: usage ?? null };
}
