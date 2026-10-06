import { randomUUID } from 'node:crypto';
import {
  runAgent,
  createTools,
  resolveMode,
  MAX_TOOL_ROUNDS,
  summarizeToolCall,
  previewToolResult,
} from '../lib/core.js';
import { openSse, readJson, sendJson, sendError } from '../lib/http.js';
import { workspaceForRequest, resolveExistingDir } from '../lib/workspace.js';
import { createSubagentTool } from '../lib/tasks.js';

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

  route('POST', '/api/sessions/:id/stop', ({ res, params }) => {
    if (!ctx.runs.isActive(params.id)) return sendJson(res, 200, { ok: true, stopped: false });
    ctx.runs.cancel(params.id);
    sendJson(res, 200, { ok: true, stopped: true });
  });

  // Reanuda un turno en curso: reproduce los eventos guardados y sigue en vivo.
  route('GET', '/api/sessions/:id/stream', ({ req, res, params, query }) => {
    if (!ctx.store.getSession(params.id)) return sendError(res, 404, 'Sesión no encontrada.');
    const from = Number(query.get('from') ?? req.headers['last-event-id'] ?? 0) || 0;
    const sse = openSse(req, res);

    const buffered = [];
    let replaying = true;
    const unsubscribe = ctx.runs.subscribe(params.id, (event) => {
      if (replaying) buffered.push(event);
      else sse.event(event.type, event.data, event.id);
    });
    const stored = ctx.store.getSessionEvents(params.id, { from });
    let cursor = from;
    for (const event of stored) {
      sse.event(event.type, event.data, event.id);
      cursor = event.id;
    }
    replaying = false;
    for (const event of buffered) {
      if (event.id > cursor) sse.event(event.type, event.data, event.id);
    }
    const active = ctx.runs.isActive(params.id);
    sse.event('resumed', { active, cursor });
    req.on('close', unsubscribe);
    if (!active) {
      sse.event('idle', {});
      sse.close();
    }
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

    if (ctx.runs.isActive(sessionId)) {
      return sendError(res, 409, 'La sesión ya tiene una respuesta en curso.');
    }

    const mode = resolveMode(body.mode ?? ctx.store.getSetting('activeMode'));
    const sse = openSse(req, res);
    ctx.runs.start(sessionId);
    const unsubscribe = ctx.runs.subscribe(sessionId, (event) => sse.event(event.type, event.data, event.id));
    // Desconectar no cancela: el run sigue y los eventos quedan persistidos.
    req.on('close', () => unsubscribe());

    const autoApprove = body.yes ?? ctx.yes;
    const asked = new Set();

    ctx.runs.emit(sessionId, 'start', { sessionId, provider: providerId, model, mode: mode.id, cwd: sessionCwd });
    ctx.runs.emit(sessionId, 'user', { content: input });

    let mcp = null;
    try {
      mcp = await ctx.getMcp();
    } catch (error) {
      ctx.runs.emit(sessionId, 'warning', { message: `MCP: ${error?.message ?? error}` });
    }

    const enabled = Array.isArray(body.tools) && body.tools.length ? body.tools : mode.tools ?? undefined;
    const onAsk = autoApprove
      ? undefined
      : async (name, args) => {
          if (ctx.isAutoApprove(sessionId)) return true;
          const askId = randomUUID();
          asked.add(askId);
          askMeta.set(askId, { sessionId });
          ctx.runs.emit(sessionId, 'permission', { askId, sessionId, name, args });
          const allow = await ctx.approvals.ask(askId);
          asked.delete(askId);
          askMeta.delete(askId);
          ctx.runs.emit(sessionId, 'permission_resolved', { askId, allow });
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
    const emitAgent = (type, data, agentId = null) => ctx.runs.emit(sessionId, type, data, { agentId });
    const tasks = createSubagentTool(ctx, {
      sessionId,
      cwd: sessionCwd,
      providerId,
      model,
      permissions: ctx.config.permissions,
      mcp,
      signal: ctx.runs.signal(sessionId),
      exclude: admin.definitions.map((d) => d.function.name),
      emit: emitAgent,
    });
    const definitions = [
      ...(exposeAdmin ? [...local.definitions, ...admin.definitions] : local.definitions),
      ...tasks.definitions,
    ];
    const execute = (name, args, context) => {
      if (tasks.handles(name)) return tasks.execute(name, args);
      if (exposeAdmin && admin.handles(name)) {
        return admin.execute(name, args, { approve: autoApprove ? async () => true : onAsk });
      }
      return local.execute(name, args, context);
    };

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
    // Persistimos el mensaje del usuario ya: asi sobrevive a un corte y la
    // reconexion puede reconstruir el turno desde el historial.
    ctx.store.addMessage(sessionId, userMessage);
    const prefixLength = messages.length;

    (async () => {
      const startedAt = Date.now();
      const partials = createPartialThrottle(300, (name, payload) => ctx.runs.emit(sessionId, name, payload));
      try {
        const result = await runAgent({
          provider,
          config,
          model,
          messages,
          tools: definitions,
          execute,
          signal: ctx.runs.signal(sessionId),
          maxRounds: Number(body.maxRounds) || ctx.effectiveMaxRounds?.() || MAX_TOOL_ROUNDS,
          maxTokens: Number(body.maxTokens) || ctx.effectiveMaxTokens?.() || 0,
          maxDurationMs: Number(body.maxDurationMs) || ctx.effectiveMaxDurationMs?.() || 0,
          stallWarnMs: body.stallWarnMs ?? ctx.config.stallWarnMs,
          contextTokens: Number(body.contextTokens) || ctx.config.contextTokens || 0,
          onEvent(event) {
            if (event.type === 'text') partials.push('text', { delta: event.delta, full: event.full });
            else if (event.type === 'reasoning') partials.push('reasoning', { delta: event.delta, full: event.full });
            else if (event.type === 'stall') {
              partials.flush();
              ctx.runs.emit(sessionId, 'stall', { seconds: event.seconds });
            } else if (event.type === 'retry') {
              partials.flush();
              ctx.runs.emit(sessionId, 'retry', { attempt: event.attempt, delayMs: event.delayMs, message: event.message });
            } else if (event.type === 'usage') {
              partials.flush();
              ctx.runs.emit(sessionId, 'usage', { tokens: event.usage });
            } else if (event.type === 'trim') {
              partials.flush();
              ctx.runs.emit(sessionId, 'trim', { trimmed: event.trimmed, dropped: event.dropped, tokens: event.tokens });
            } else if (event.type === 'tool_round') {
              partials.flush();
              ctx.runs.emit(sessionId, 'tools', { toolCalls: event.toolCalls });
            } else if (event.type === 'tool_call') {
              partials.flush();
              ctx.runs.emit(sessionId, 'tool_call', {
                id: event.id,
                name: event.name,
                args: event.args,
                summary: summarizeToolCall(event.name, event.args),
              });
            } else if (event.type === 'tool_result') {
              partials.flush();
              const { preview, truncated } = previewToolResult(event.name, event.result);
              const failed = /^Error|^Permiso denegado/i.test(String(event.result));
              ctx.runs.emit(sessionId, 'tool_result', { id: event.id, name: event.name, preview, truncated, failed });
            } else if (event.type === 'repeat') {
              partials.flush();
              ctx.runs.emit(sessionId, 'repeat', { name: event.name, count: event.count });
            }
          },
        });
        partials.flush();

        const newMessages = result.messages
          .slice(prefixLength)
          .map((message) => (message.role === 'assistant' ? { ...message, mode: mode.id } : message));
        ctx.store.addMessages(sessionId, newMessages);
        const current = ctx.store.getSession(sessionId);
        const title =
          current && (!current.title || current.title === 'Nueva sesión') ? input.slice(0, 60) : undefined;
        ctx.store.touchSession(sessionId, { provider: providerId, model, title });
        const toolCalls = newMessages.filter((message) => message.role === 'tool').length;
        const durationMs = Date.now() - startedAt;
        if (result.stopReason === 'aborted') ctx.runs.emit(sessionId, 'aborted', { durationMs, toolCalls });
        else
          ctx.runs.emit(sessionId, 'done', {
            sessionId,
            content: result.content,
            rounds: result.rounds,
            stopReason: result.stopReason,
            wrappedUp: result.wrappedUp === true,
            continuable: result.stopReason !== 'end_turn',
            tokens: result.usage ?? null,
            toolCalls,
            durationMs,
          });
      } catch (error) {
        partials.flush();
        if (error?.name === 'AbortError') ctx.runs.emit(sessionId, 'aborted', {});
        else ctx.runs.emit(sessionId, 'error', { message: error?.message ?? String(error) });
      } finally {
        unsubscribe();
        sse.close();
        ctx.runs.finish(sessionId);
      }
    })();
  });
}
