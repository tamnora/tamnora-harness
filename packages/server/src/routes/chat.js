import { runAgent, createTools, MAX_TOOL_ROUNDS } from '../lib/core.js';
import { openSse, readJson, sendError } from '../lib/http.js';

export function registerChat(route, ctx) {
  route('POST', '/api/chat', async ({ req, res }) => {
    const body = await readJson(req);
    const input = String(body.input ?? '').trim();
    if (!input) return sendError(res, 400, 'Falta "input".');

    const providerId = body.provider || ctx.effectiveProviderId();
    const model = body.model || ctx.effectiveModel();
    if (!model) return sendError(res, 400, 'Falta "model" (en el cuerpo, en Ajustes o en tamnora.json).');

    const sse = openSse(req, res);
    const controller = new AbortController();
    req.on('close', () => controller.abort());

    let sessionId = body.sessionId;
    let history = [];
    if (sessionId) {
      const existing = ctx.store.getSession(sessionId);
      if (!existing) return sendError(res, 404, 'Sesión no encontrada.');
      history = ctx.store.getMessages(sessionId);
    } else {
      sessionId = ctx.store.createSession({
        title: input.slice(0, 60),
        provider: providerId,
        model,
        cwd: ctx.cwd,
      });
    }
    sse.event('start', { sessionId, provider: providerId, model });
    sse.event('user', { content: input });

    let mcp = null;
    try {
      mcp = await ctx.getMcp();
    } catch (error) {
      sse.event('warning', { message: `MCP: ${error?.message ?? error}` });
    }

    const enabled = Array.isArray(body.tools) && body.tools.length ? body.tools : undefined;
    const { definitions, execute } = createTools({
      root: ctx.cwd,
      enabled,
      permissions: ctx.config.permissions,
      yes: body.yes ?? ctx.yes,
      mcp,
    });

    const { provider, config } = ctx.resolveProvider({
      ...ctx.providerSettings(providerId),
      apiKey: ctx.apiKeyFor(providerId),
      baseUrl: body.baseUrl || ctx.providerSettings(providerId).baseUrl,
    });

    const messages = [
      { role: 'system', content: ctx.systemPrompt },
      ...history,
      { role: 'user', content: input },
    ];

    try {
      const result = await runAgent({
        provider,
        config,
        model,
        messages,
        tools: definitions,
        execute,
        signal: controller.signal,
        maxRounds: Number(body.maxRounds) || ctx.config.maxRounds || MAX_TOOL_ROUNDS,
        onEvent(event) {
          if (event.type === 'text') sse.event('text', { delta: event.delta, full: event.full });
          else if (event.type === 'reasoning') sse.event('reasoning', { delta: event.delta, full: event.full });
          else if (event.type === 'tool_round') sse.event('tools', { toolCalls: event.toolCalls });
          else if (event.type === 'tool_call') sse.event('tool_call', { name: event.name, args: event.args });
          else if (event.type === 'tool_result')
            sse.event('tool_result', { name: event.name, result: String(event.result).slice(0, 8000) });
        },
      });

      const newMessages = result.messages.slice(1 + history.length);
      ctx.store.addMessages(sessionId, newMessages);
      ctx.store.touchSession(sessionId, { provider: providerId, model });
      sse.event('done', {
        sessionId,
        content: result.content,
        rounds: result.rounds,
        stopReason: result.stopReason,
      });
    } catch (error) {
      if (error?.name === 'AbortError') sse.event('aborted', {});
      else sse.event('error', { message: error?.message ?? String(error) });
    } finally {
      sse.close();
    }
  });
}
