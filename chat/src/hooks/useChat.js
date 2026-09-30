import { useState, useCallback, useRef } from 'react';
import { SYSTEM_PROMPT } from '@/lib/models';
import { runAgent } from '@/lib/agent';
import { resolveProviderRuntime } from '@/lib/providers';

/**
 * Manages the conversation history and streams responses from the configured
 * provider (OpenRouter, any OpenAI-compatible API, Ollama) through the
 * provider-agnostic agent loop in `lib/agent.js`.
 *
 * @param {object} opts
 * @param {string} [opts.systemPrompt]
 * @param {object[]} [opts.toolDefinitions] - OpenAI-schema tools sent to the API
 * @param {object[]} [opts.webhookTools] - user-defined webhook tools (execution routing)
 * @param {string} [opts.userLocation] - user location for get_user_location
 * @param {object} [opts.mcp] - MCP registry: { handles(name), call(name, args) }
 * @param {object} [opts.provider] - { providerId, apiKey, baseUrl, customProviders }
 */
export function useChat({
  systemPrompt = SYSTEM_PROMPT,
  toolDefinitions = [],
  webhookTools = [],
  userLocation = '',
  mcp = null,
  provider = {},
} = {}) {
  const [messages, setMessages] = useState([]);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState(null);
  const abortRef = useRef(null);

  // Sync refs during render (no useEffect needed — safe to assign synchronously)
  const systemPromptRef = useRef(systemPrompt);
  const toolDefsRef = useRef(toolDefinitions);
  const webhookToolsRef = useRef(webhookTools);
  const userLocationRef = useRef(userLocation);
  const mcpRef = useRef(mcp);
  const providerRef = useRef(provider);
  systemPromptRef.current = systemPrompt;
  toolDefsRef.current = toolDefinitions;
  webhookToolsRef.current = webhookTools;
  userLocationRef.current = userLocation;
  mcpRef.current = mcp;
  providerRef.current = provider;

  const reset = useCallback(() => {
    if (abortRef.current) abortRef.current.abort();
    setMessages([]);
    setError(null);
    setStreaming(false);
  }, []);

  const sendMessage = useCallback(
    async ({ text, imageUrl = null, modelId }) => {
      setError(null);

      const userContent = imageUrl
        ? [
            { type: 'text', text },
            { type: 'image_url', image_url: { url: imageUrl } },
          ]
        : text;

      const userMsg = { role: 'user', content: userContent };
      const workingHistory = [
        { role: 'system', content: systemPromptRef.current },
        ...messages,
        userMsg,
      ];

      setMessages((prev) => [...prev, userMsg, { role: 'assistant', content: '' }]);
      setStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;

      const updateLast = (patch) =>
        setMessages((prev) => {
          const updated = [...prev];
          updated[updated.length - 1] = { ...updated[updated.length - 1], ...patch };
          return updated;
        });

      let sawText = false;
      const onEvent = (ev) => {
        if (ev.type === 'text') {
          sawText = true;
          updateLast({ role: 'assistant', content: ev.full, isReasoning: false });
        } else if (ev.type === 'reasoning') {
          if (!sawText) updateLast({ role: 'assistant', content: ev.full, isReasoning: true });
        } else if (ev.type === 'tool_round') {
          updateLast({
            role: 'assistant',
            content: ev.content || '⚙️ Ejecutando herramientas...',
            toolCalls: ev.toolCalls,
            isReasoning: false,
          });
          setMessages((prev) => [...prev, { role: 'assistant', content: '' }]);
          sawText = false;
        }
      };

      try {
        const { provider: adapter, config } = resolveProviderRuntime(providerRef.current);

        const result = await runAgent({
          provider: adapter,
          config,
          model: modelId,
          messages: workingHistory,
          tools: toolDefsRef.current,
          toolContext: {
            webhookTools: webhookToolsRef.current,
            userLocation: userLocationRef.current,
            mcp: mcpRef.current,
          },
          signal: controller.signal,
          onEvent,
        });

        if (result.content) {
          updateLast({ role: 'assistant', content: result.content, isReasoning: false });
        } else if (result.stopReason === 'max_rounds') {
          updateLast({
            role: 'assistant',
            content: '⚠️ Se alcanzó el límite de rondas de herramientas sin una respuesta final.',
          });
        }
      } catch (err) {
        if (err.name === 'AbortError') return;
        const errorText = err.message || 'Error desconocido';
        setError(errorText);
        updateLast({
          role: 'assistant',
          content: `Lo siento, ha ocurrido un error al procesar tu mensaje: ${errorText}`,
          isError: true,
        });
      } finally {
        setStreaming(false);
        abortRef.current = null;
      }
    },
    [messages]
  );

  const downloadConversation = useCallback(() => {
    const text = messages
      .filter((m) => m.role !== 'system')
      .map((m) => {
        const content = typeof m.content === 'string' ? m.content : JSON.stringify(m.content);
        return `${m.role === 'user' ? 'Tú' : 'Asistente'}: ${content}`;
      })
      .join('\n\n');

    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const now = new Date();
    const ts = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tamnora-chat_${ts}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }, [messages]);

  return { messages, streaming, error, sendMessage, reset, downloadConversation };
}
