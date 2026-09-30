// Shared streaming parsers for provider adapters.
//
// OpenAI-compatible providers (OpenRouter, OpenAI, Groq, Ollama's /v1,
// llama.cpp server, vLLM, ...) speak SSE with `choices[0].delta`.
// Ollama's native endpoint speaks NDJSON with `message` objects.

/**
 * Parse an OpenAI-compatible SSE stream.
 * @returns {Promise<{content:string, reasoning:string, toolCalls:object[]}>}
 */
export async function readOpenAISSE(response, { onEvent } = {}) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let partial = '';
  let content = '';
  let reasoning = '';
  const toolCalls = [];

  while (true) {
    const { done, value } = await reader.read();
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
      const delta = parsed.choices?.[0]?.delta;
      if (!delta) continue;

      if (delta.content) {
        content += delta.content;
        onEvent?.({ type: 'text', delta: delta.content, full: content });
      }
      if (delta.reasoning) {
        reasoning += delta.reasoning;
        onEvent?.({ type: 'reasoning', delta: delta.reasoning, full: reasoning });
      }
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

  return finalize({ content, reasoning, toolCalls });
}

/**
 * Parse Ollama's native NDJSON stream (`/api/chat`).
 * @returns {Promise<{content:string, reasoning:string, toolCalls:object[]}>}
 */
export async function readNDJSON(response, { onEvent } = {}) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let partial = '';
  let content = '';
  let reasoning = '';
  const toolCalls = [];
  let serverError = null;

  const handleLine = (line) => {
    if (!line.trim()) return;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    if (parsed.error) {
      serverError = parsed.error;
      return;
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
    const { done, value } = await reader.read();
    if (done) break;
    partial += decoder.decode(value, { stream: true });
    const lines = partial.split('\n');
    partial = lines.pop();
    for (const line of lines) handleLine(line);
  }
  if (partial.trim()) handleLine(partial);

  if (serverError) throw new Error(serverError);
  return finalize({ content, reasoning, toolCalls });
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

function finalize({ content, reasoning, toolCalls }) {
  const calls = toolCalls.filter(Boolean);
  // Some reasoning models respond only through `reasoning` and close with
  // empty content; use it as a fallback to avoid false "empty response" errors.
  if (!content && reasoning.trim()) content = reasoning.trim();
  if (!content && calls.length === 0) {
    throw new Error('La respuesta del modelo llegó vacía. Intenta de nuevo.');
  }
  return { content, reasoning, toolCalls: calls };
}
