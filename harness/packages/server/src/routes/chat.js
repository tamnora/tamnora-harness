import { runAgent, createTools, MAX_TOOL_ROUNDS } from '../lib/core.js';
import { openSse, readJson, sendError } from '../lib/http.js';
import { workspaceForRequest, resolveExistingDir } from '../lib/workspace.js';

/**
 * Emit streaming partials at most once per `ms` window, keeping only the
 * latest payload per event (openbridge-style throttling: the payload carries
 * the cumulative `full`, so last-wins is lossless).
 */
function createPartialThrottle(ms, emit) {
  const pending = new Map();
  let timer = null;

  const drain = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const entries = [...pending.entries()];
    pending.clear();
    for (const [name, payload] of entries) emit(name, payload);
  };

  return {
    push(name, payload) {
      pending.set(name, payload);
      if (timer) return;
      timer = setTimeout(drain, ms);
      timer.unref?.();
    },
    flush: drain,
  };
}

export function registerChat(route, ctx) {
  route('POST', '/api/chat', async ({ req, res }) => {
    const body = await readJson(req);
    const input = String(body.input ?? '').trim();
    if (!input) return sendError(res, 400, 'Falta "input".');

    const providerId = body.provider || ctx.effectiveProviderId();
    const model = body.model || ctx.effectiveModel();
    if (!model) return sendError(res, 400, 'Falta "model" (en el cuerpo, en Ajustes o en tamnora.json).');

    let sessionId = body.sessionId;
    let history = [];
    let sessionCwd;
    if (sessionId) {
      const existing = ctx.store.getSession(sessionId);
      if (!existing) return sendError(res, 404, 'Sesión no encontrada.');
      history = ctx.store.getMessages(sessionId);
      try {
        sessionCwd = resolveExistingDir(existing.cwd || ctx.cwd);
      } catch {
        sessionCwd = ctx.cwd;
      }
    } else {
      try {
        sessionCwd = workspaceForRequest({ req, raw: body.cwd, fallback: ctx.cwd });
      } catch (error) {
        return sendError(res, 400, error.message);
      }
      sessionId = ctx.store.createSession({
        title: input.slice(0, 60),
        provider: providerId,
        model,
        cwd: sessionCwd,
      });
    }

    const sse = openSse(req, res);
    const controller = new AbortController();
    req.on('close', () => controller.abort());

    sse.event('start', { sessionId, provider: providerId, model, cwd: sessionCwd });
    sse.event('user', { content: input });

    let mcp = null;
    try {
      mcp = await ctx.getMcp();
    } catch (error) {
      sse.event('warning', { message: `MCP: ${error?.message ?? error}` });
    }

    const enabled = Array.isArray(body.tools) && body.tools.length ? body.tools : undefined;
    const { definitions, execute } = createTools({
      root: sessionCwd,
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
      const partials = createPartialThrottle(300, (name, payload) => sse.event(name, payload));
      const result = await runAgent({
        provider,
        config,
        model,
        messages,
        tools: definitions,
        execute,
        signal: controller.signal,
        maxRounds: Number(body.maxRounds) || ctx.config.maxRounds || MAX_TOOL_ROUNDS,
        stallWarnMs: body.stallWarnMs ?? ctx.config.stallWarnMs,
        onEvent(event) {
          if (event.type === 'text') partials.push('text', { delta: event.delta, full: event.full });
          else if (event.type === 'reasoning') partials.push('reasoning', { delta: event.delta, full: event.full });
          else if (event.type === 'stall') {
            partials.flush();
            sse.event('stall', { seconds: event.seconds });
          } else if (event.type === 'tool_round') {
            partials.flush();
            sse.event('tools', { toolCalls: event.toolCalls });
          } else if (event.type === 'tool_call') {
            partials.flush();
            sse.event('tool_call', { name: event.name, args: event.args });
          } else if (event.type === 'tool_result') {
            partials.flush();
            sse.event('tool_result', { name: event.name, result: String(event.result).slice(0, 8000) });
          }
        },
      });
      partials.flush();

      const newMessages = result.messages.slice(1 + history.length);
      ctx.store.addMessages(sessionId, newMessages);
      ctx.store.touchSession(sessionId, { provider: providerId, model });
      sse.event('done', {
        sessionId,
        content: result.content,
        rounds: result.rounds,
        stopReason: result.stopReason,
        tokens: result.usage ?? null,
      });
    } catch (error) {
      if (error?.name === 'AbortError') sse.event('aborted', {});
      else sse.event('error', { message: error?.message ?? String(error) });
    } finally {
      sse.close();
    }
  });
}
