import { randomUUID } from 'node:crypto';
import {
  runAgent,
  createTools,
  resolveMode,
  normalizeEffort,
  MAX_TOOL_ROUNDS,
} from '../lib/core.js';
import { openSse, readJson, sendJson, sendError } from '../lib/http.js';
import { workspaceForRequest, resolveExistingDir, localOk } from '../lib/workspace.js';
import { createSubagentTool } from '../lib/tasks.js';
import { enabledAgents } from '../lib/agents.js';
import {
  combineToolset,
  combineLifecycle,
  composeAgentMessages,
  buildUserMessage,
  resolveProviderFor,
  toolCallPayload,
  toolResultPayload,
} from '../lib/agentRun.js';
import { fraseInicio, fraseFin, fraseError, createFiltroTools } from '../lib/announcer.js';
import { resolveAdvisor, advisorShouldRun, consultAdvisor } from '../lib/advisor.js';
import { maybeAutoCompact } from '../lib/compact.js';
import { createRulesInjector } from '../lib/rules.js';
import { createCheckpointer } from '../lib/checkpoints.js';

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

  // Lo pendiente, para que un cliente sin stream abierto (el celular mirando
  // otra sesion) sepa igual que hay un permiso esperando.
  route('GET', '/api/permissions', ({ res, query }) => {
    const sessionId = query.get('sessionId') ?? undefined;
    sendJson(res, 200, { pending: ctx.approvals.list({ sessionId }) });
  });

  // Respuesta de un formulario interactivo (`ask_user`).
  route('POST', '/api/questions/:askId', async ({ req, res, params }) => {
    const body = await readJson(req);
    const answers = body.answers && typeof body.answers === 'object' ? body.answers : {};
    if (!ctx.questions.answer(params.askId, answers)) {
      return sendError(res, 404, 'Formulario expirado o inexistente.');
    }
    sendJson(res, 200, { ok: true });
  });

  route('GET', '/api/questions', ({ res, query }) => {
    const sessionId = query.get('sessionId') ?? undefined;
    sendJson(res, 200, { pending: ctx.questions.list({ sessionId }) });
  });

  route('POST', '/api/sessions/:id/stop', ({ res, params }) => {
    if (!ctx.runs.isActive(params.id)) return sendJson(res, 200, { ok: true, stopped: false });
    ctx.runs.cancel(params.id);
    // Un run esperando una aprobacion o un formulario quedaria colgado: los
    // resolvemos para que el bucle del agente pueda desenrollarse y termine.
    ctx.approvals.cancelForSession(params.id);
    ctx.questions.cancelForSession(params.id);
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

    let sessionId = body.sessionId;
    let history = [];
    let sessionCwd;
    let session = null;
    if (sessionId) {
      session = ctx.store.getSession(sessionId);
      if (!session) return sendError(res, 404, 'Sesión no encontrada.');
      history = ctx.store.getMessages(sessionId);
      try {
        sessionCwd = resolveExistingDir(session.cwd || ctx.cwd);
      } catch {
        sessionCwd = ctx.cwd;
      }
    }

    // Cada sesion tiene su propio "tipo de agente": el proveedor/modelo/modo
    // guardados en la sesion mandan sobre el default global. El cuerpo solo los
    // pisa si vienen explicitos.
    const providerId = body.provider || session?.provider || ctx.effectiveProviderId();
    const model = body.model || session?.model || ctx.effectiveModel();
    if (!model) return sendError(res, 400, 'Falta "model" (en el cuerpo, en Ajustes o en tamnora.json).');
    const mode = resolveMode(body.mode ?? session?.meta?.mode ?? ctx.store.getSetting('activeMode'));
    // Esfuerzo de razonamiento: cuerpo > sesión > default global/config.
    const effort = normalizeEffort(body.effort ?? session?.meta?.effort ?? ctx.effectiveEffort?.());

    if (!sessionId) {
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
        meta: { mode: mode.id, effort },
      });
    }

    if (ctx.runs.isActive(sessionId)) {
      // "Interrumpir": si el cliente lo pide, cancelamos el run en curso y
      // esperamos a que se desenrolle antes de arrancar el nuevo. Sin esto, un
      // segundo mensaje del mismo cliente chocaria con el 409.
      if (body.interrupt !== true) {
        return sendError(res, 409, 'La sesión ya tiene una respuesta en curso.');
      }
      ctx.runs.cancel(sessionId);
      ctx.approvals.cancelForSession(sessionId);
      ctx.questions.cancelForSession(sessionId);
      await ctx.runs.waitForIdle(sessionId);
    }

    const sse = openSse(req, res);
    ctx.runs.start(sessionId);
    const unsubscribe = ctx.runs.subscribe(sessionId, (event) => sse.event(event.type, event.data, event.id));
    // Desconectar no cancela: el run sigue y los eventos quedan persistidos.
    req.on('close', () => unsubscribe());

    // `yes`/`baseUrl` del cuerpo solo valen en conexiones locales: remoto,
    // auto-aprobar permisos o redirigir el proveedor (con la API key) a un
    // baseUrl ajeno seria una puerta abierta.
    const autoApprove = Boolean(localOk(req) ? (body.yes ?? ctx.yes) : ctx.yes);
    const baseUrlOverride = localOk(req) ? String(body.baseUrl || '') : '';
    const asked = new Set();

    ctx.runs.emit(sessionId, 'start', {
      sessionId,
      provider: providerId,
      model,
      mode: mode.id,
      effort,
      cwd: sessionCwd,
      say: fraseInicio(),
    });
    ctx.runs.emit(sessionId, 'user', { content: input });

    let mcp = null;
    try {
      mcp = await ctx.getMcp();
    } catch (error) {
      ctx.runs.emit(sessionId, 'warning', { message: `MCP: ${error?.message ?? error}` });
    }

    // `body.tools` acota pero nunca amplia: se intersecta con las tools del modo
    // (un request no puede pedir `bash` en modo Plan).
    let enabled = mode.tools ?? undefined;
    if (Array.isArray(body.tools) && body.tools.length) {
      enabled = enabled ? body.tools.filter((t) => enabled.includes(t)) : body.tools;
    }
    const onAsk = autoApprove
      ? undefined
      : async (name, args) => {
          if (ctx.isAutoApprove(sessionId)) return true;
          const askId = randomUUID();
          asked.add(askId);
          askMeta.set(askId, { sessionId });
          ctx.runs.emit(sessionId, 'permission', { askId, sessionId, name, args });
          const allow = await ctx.approvals.ask(askId, { sessionId, name, args });
          asked.delete(askId);
          askMeta.delete(askId);
          ctx.runs.emit(sessionId, 'permission_resolved', { askId, allow });
          return allow;
        };
    const onQuestion = async ({ title, questions }) => {
      const askId = randomUUID();
      ctx.runs.emit(sessionId, 'question', { askId, sessionId, title, questions });
      const result = await ctx.questions.ask(askId, { sessionId, title, questions });
      ctx.runs.emit(sessionId, 'question_answered', { askId, answers: result.answers, cancelled: !result.ok });
      return result;
    };
    const local = createTools({
      root: sessionCwd,
      enabled,
      permissions: ctx.config.permissions,
      writeExtensions: mode.writeExtensions,
      yes: autoApprove,
      onAsk,
      onQuestion,
      mcp,
      mcpMode: ctx.effectiveMcpMode(),
      mcpPinned: ctx.effectiveMcpPinned(),
      signal: ctx.runs.signal(sessionId),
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
      parentMode: mode,
      effort,
      agents: enabledAgents(ctx),
      permissions: ctx.config.permissions,
      mcp,
      mcpMode: ctx.effectiveMcpMode(),
      mcpPinned: ctx.effectiveMcpPinned(),
      signal: ctx.runs.signal(sessionId),
      exclude: [...admin.definitions.map((d) => d.function.name), ...(ctx.plugins?.list?.().map((t) => t.name) ?? [])],
      emit: emitAgent,
    });
    const approve = autoApprove ? async () => true : (name, args) => onAsk(name, args);
    const { definitions, execute } = combineToolset({
      local,
      admin,
      tasks,
      plugins: exposeAdmin ? ctx.plugins : null,
      exposeAdmin,
      approve,
    });

    const { provider, config } = resolveProviderFor(ctx, providerId, {
      baseUrl: baseUrlOverride || ctx.providerSettings(providerId).baseUrl,
    });

    const userMessage = buildUserMessage(input, images);

    let sessionRecord = ctx.store.getSession(sessionId);
    const contextTokens = Number(body.contextTokens) || ctx.config.contextTokens || 0;
    // Auto-compactación: si el historial vigente ya no entra en el contexto,
    // resumimos lo viejo y seguimos con el resumen + lo reciente. No borra nada.
    try {
      const compacted = await maybeAutoCompact(ctx, sessionRecord, history, { contextTokens });
      if (compacted) {
        ctx.runs.emit(sessionId, 'compacted', { summarized: compacted.summarized, contextTokens });
        sessionRecord = ctx.store.getSession(sessionId);
      }
    } catch (error) {
      ctx.runs.emit(sessionId, 'warning', { message: `auto-compact: ${error?.message ?? error}` });
    }
    const messages = await composeAgentMessages({
      ctx,
      cwd: sessionCwd,
      mode,
      history,
      userMessage,
      sessionRecord,
    });
    // Persistimos el mensaje del usuario ya: asi sobrevive a un corte y la
    // reconexion puede reconstruir el turno desde el historial.
    const userMessageId = ctx.store.addMessage(sessionId, userMessage);
    const prefixLength = messages.length;
    const onLifecycle = combineLifecycle([
      createRulesInjector({ cwd: sessionCwd, patterns: ctx.config.rules ?? [] }),
      createCheckpointer(ctx, { sessionId, cwd: sessionCwd, turnId: userMessageId }),
      ctx.hooks ? (event) => ctx.hooks.dispatch(event) : null,
    ]);

    (async () => {
      const startedAt = Date.now();
      const filtroTools = createFiltroTools();
      const partials = createPartialThrottle(300, (name, payload) => ctx.runs.emit(sessionId, name, payload));
      try {
        const result = await runAgent({
          provider,
          config,
          model,
          messages,
          tools: definitions,
          execute,
          toolContext: { cwd: sessionCwd, sessionId },
          onLifecycle: onLifecycle ?? undefined,
          redactExtra: ctx.secretExtra?.() ?? [],
          signal: ctx.runs.signal(sessionId),
          maxRounds: Number(body.maxRounds) || ctx.effectiveMaxRounds?.() || MAX_TOOL_ROUNDS,
          maxTokens: Number(body.maxTokens) || ctx.effectiveMaxTokens?.() || 0,
          maxDurationMs: Number(body.maxDurationMs) || ctx.effectiveMaxDurationMs?.() || 0,
          maxOutputTokens: Number(body.maxOutputTokens) || ctx.effectiveMaxOutputTokens?.() || 0,
          promptCaching: ctx.effectivePromptCaching?.() ?? ctx.config.promptCaching === true,
          reasoningEffort: effort,
          stallWarnMs: body.stallWarnMs ?? ctx.config.stallWarnMs,
          contextTokens,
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
              const payload = toolCallPayload(event);
              ctx.runs.emit(sessionId, 'tool_call', { ...payload, say: filtroTools(event.name, payload.summary) });
            } else if (event.type === 'tool_result') {
              partials.flush();
              ctx.runs.emit(sessionId, 'tool_result', {
                id: event.id,
                name: event.name,
                ...toolResultPayload(event),
              });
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
        ctx.store.touchSession(sessionId, { provider: providerId, model, title, meta: { mode: mode.id } });
        const toolCalls = newMessages.filter((message) => message.role === 'tool').length;
        const durationMs = Date.now() - startedAt;
        if (result.stopReason === 'aborted')
          ctx.runs.emit(sessionId, 'aborted', { durationMs, toolCalls, say: fraseFin({ stopReason: 'aborted' }) });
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
            say: fraseFin({ stopReason: result.stopReason, rounds: result.rounds, toolCalls, durationMs }),
          });

        // El asesor va despues del `done` pero antes del `finally`, asi el run
        // sigue vivo y el evento llega/persiste. Puede quedarse callado.
        const advisorOptions = resolveAdvisor(ctx.app);
        if (
          result.stopReason !== 'aborted' &&
          advisorOptions.enabled &&
          advisorShouldRun({ toolCalls, answer: result.content })
        ) {
          // El asesor puede tener proveedor/modelo propios; si no, usa los activos.
          let advisorProvider = provider;
          let advisorConfig = config;
          let advisorModel = model;
          if (advisorOptions.provider || advisorOptions.model) {
            const resolved = resolveProviderFor(ctx, advisorOptions.provider || providerId);
            advisorProvider = resolved.provider;
            advisorConfig = resolved.config;
            advisorModel = advisorOptions.model || model;
          }
          const advice = await consultAdvisor({
            provider: advisorProvider,
            config: advisorConfig,
            model: advisorModel,
            signal: ctx.runs.signal(sessionId),
            userInput: input,
            answer: result.content,
            messages: newMessages,
            options: advisorOptions,
          });
          // Un solo mensaje (estilo Jarvis): el asesor arranca con el resumen y
          // sigue con la alerta/consejo en el mismo texto. Una sola locucion.
          if (advice?.speak) {
            ctx.store.addMessage(sessionId, {
              role: 'assistant',
              name: 'advisor',
              content: advice.text,
              mode: advice.kind,
            });
            ctx.runs.emit(sessionId, 'advice', { text: advice.text, kind: advice.kind, say: advice.text });
            ctx.hooks?.dispatch({ type: 'advice', sessionId, text: advice.text, kind: advice.kind });
          }
        }
      } catch (error) {
        partials.flush();
        if (error?.name === 'AbortError') ctx.runs.emit(sessionId, 'aborted', { say: fraseFin({ stopReason: 'aborted' }) });
        else ctx.runs.emit(sessionId, 'error', { message: error?.message ?? String(error), say: fraseError() });
      } finally {
        unsubscribe();
        sse.close();
        ctx.runs.finish(sessionId);
      }
    })();
  });
}
