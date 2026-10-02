import { randomUUID } from 'node:crypto';
import { runAgent, createTools, resolveMode, MAX_TOOL_ROUNDS } from '../lib/core.js';
import { openSse, readJson, sendJson, sendError } from '../lib/http.js';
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
  const askMeta = new Map();

  route('POST', '/api/permissions/:askId', async ({ req, res, params }) => {
    const body = await readJson(req);
    const meta = askMeta.get(params.askId);
    const allow = Boolean(body.allow);
    if (!ctx.approvals.decide(params.askId, allow)) {
      return sendError(res, 404, 'Solicitud de permiso expirada o inexistente.');
    }
    askMeta.delete(params.askId);
    const scope = body.scope === 'session' ? 'session' : 'once';
    if (allow && scope === 'session' && meta?.sessionId) ctx.setAutoApprove(meta.sessionId, true);
    sendJson(res, 200, { ok: true, allow, scope });
  });

  route('POST', '/api/chat', async ({ req, res }) => {
    const body = await readJson(req);
    const input = String(body.input ?? '').trim();
    const images = (Array.isArray(body.images) ? body.images : []).filter(
      (url) => typeof url === 'string' && url.startsWith('data:image/')
    );
    if (!input && !images.length) return sendError(res, 400, 'Falta "input".');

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
        title: (input || 'Imagen').slice(0, 60),
        provider: providerId,
        model,
        cwd: sessionCwd,
      });
    }

    const mode = resolveMode(body.mode ?? ctx.store.getSetting('activeMode'));

    const sse = openSse(req, res);
    const controller = new AbortController();
    const autoApprove = body.yes ?? ctx.yes;
    const asked = new Set();
    req.on('close', () => {
      controller.abort();
      ctx.approvals.cancel(asked);
    });

    sse.event('start', { sessionId, provider: providerId, model, mode: mode.id, cwd: sessionCwd });
    sse.event('user', { content: input });

    let mcp = null;
    try {
      mcp = await ctx.getMcp();
    } catch (error) {
      sse.event('warning', { message: `MCP: ${error?.message ?? error}` });
    }

    const enabled = Array.isArray(body.tools) && body.tools.length ? body.tools : mode.tools ?? undefined;
    const onAsk = autoApprove
      ? undefined
      : async (name, args) => {
          if (ctx.isAutoApprove(sessionId)) return true;
          const askId = randomUUID();
          asked.add(askId);
          askMeta.set(askId, { sessionId });
          sse.event('permission', { askId, sessionId, name, args });
          const allow = await ctx.approvals.ask(askId);
          asked.delete(askId);
          askMeta.delete(askId);
          sse.event('permission_resolved', { askId, allow });
          return allow;
        };
    const local = createTools({
      root: sessionCwd,
      enabled,
      permissions: ctx.config.permissions,
      yes: autoApprove,
      onAsk,
      mcp,
    });
    // En modo plan (solo lectura) no exponemos las tools de administración.
    const exposeAdmin = !mode.tools;
    const admin = ctx.agentTools;
    const definitions = exposeAdmin ? [...local.definitions, ...admin.definitions] : local.definitions;
    const execute = (name, args, context) =>
      exposeAdmin && admin.handles(name)
        ? admin.execute(name, args, { approve: autoApprove ? async () => true : onAsk })
        : local.execute(name, args, context);

    const { provider, config } = ctx.resolveProvider({
      ...ctx.providerSettings(providerId),
      apiKey: ctx.apiKeyFor(providerId),
      baseUrl: body.baseUrl || ctx.providerSettings(providerId).baseUrl,
    });

    const userMessage = images.length
      ? {
          role: 'user',
          content: [
            { type: 'text', text: input },
            ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
          ],
        }
      : { role: 'user', content: input };

    const sessionRecord = ctx.store.getSession(sessionId);
    const goal = sessionRecord?.meta?.goal;
    const summary = sessionRecord?.meta?.summary;
    const basePrompt = await ctx.systemPromptFor(sessionCwd);
    const messages = [
      { role: 'system', content: mode.systemPrompt ? `${basePrompt}\n\n${mode.systemPrompt}` : basePrompt },
      ...(goal ? [{ role: 'system', content: `Objetivo de la sesión: ${goal}` }] : []),
      ...(summary ? [{ role: 'system', content: `Resumen de la conversación anterior:\n${summary}` }] : []),
      ...history,
      userMessage,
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
        contextTokens: Number(body.contextTokens) || ctx.config.contextTokens || 0,
        onEvent(event) {
          if (event.type === 'text') partials.push('text', { delta: event.delta, full: event.full });
          else if (event.type === 'reasoning') partials.push('reasoning', { delta: event.delta, full: event.full });
          else if (event.type === 'stall') {
            partials.flush();
            sse.event('stall', { seconds: event.seconds });
          } else if (event.type === 'retry') {
            partials.flush();
            sse.event('retry', { attempt: event.attempt, delayMs: event.delayMs, message: event.message });
          } else if (event.type === 'trim') {
            partials.flush();
            sse.event('trim', { trimmed: event.trimmed, dropped: event.dropped, tokens: event.tokens });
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

      const newMessages = result.messages
        .slice(1 + history.length)
        .map((message) => (message.role === 'assistant' ? { ...message, mode: mode.id } : message));
      ctx.store.addMessages(sessionId, newMessages);
      const current = ctx.store.getSession(sessionId);
      const title =
        current && (!current.title || current.title === 'Nueva sesión') ? input.slice(0, 60) : undefined;
      ctx.store.touchSession(sessionId, { provider: providerId, model, title });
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
