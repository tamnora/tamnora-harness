import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  runAgent,
  runObjective,
  buildAttemptMessages,
  createTools,
  resolveMode,
  normalizeEffort,
  MAX_TOOL_ROUNDS,
} from '../lib/core.js';
import { openSse, readJson, sendJson, sendError } from '../lib/http.js';
import { workspaceForRequest, resolveExistingDir, localOk } from '../lib/workspace.js';
import { createSubagentTool } from '../lib/tasks.js';
import { generateImage } from '../lib/imagegen.js';
import { enabledAgents, findAgent } from '../lib/agents.js';
import { mentionDirective, resolveMention } from '../lib/mentions.js';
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
import { maybeAutoCompact } from '../lib/compact.js';
import { createRulesInjector } from '../lib/rules.js';
import { createCheckpointer } from '../lib/checkpoints.js';
import { createAttemptFiles, createObjectiveVerifier, objectiveBackoff, readObjective } from '../lib/objectives.js';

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

  // Full autonomo: la sesion aprueba los permisos sola y no abre formularios.
  // Vive en memoria (se pierde al reiniciar el server), igual que el
  // auto-approve que activa el boton "autorizar todo" de una tarjeta.
  route('GET', '/api/sessions/:id/autonomy', ({ res, params }) => {
    sendJson(res, 200, { sessionId: params.id, autonomy: ctx.isAutoApprove(params.id) });
  });

  route('POST', '/api/sessions/:id/autonomy', async ({ req, res, params }) => {
    if (!ctx.store.getSession(params.id)) return sendError(res, 404, 'Sesión inexistente.');
    const body = await readJson(req).catch(() => ({}));
    ctx.setAutoApprove(params.id, body?.on === true);
    sendJson(res, 200, { ok: true, sessionId: params.id, autonomy: body?.on === true });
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
    // Objetivo: se valida ANTES de arrancar el run (un objetivo mal escrito no se
    // ignora en silencio, porque el turno correria sin verificar nada).
    // El objetivo solo tiene sentido en modo Autónomo: pedirlo explicito en otro
    // modo es una contradiccion (400) y el heredado de la sesion se ignora, para
    // que volver a Build no arrastre una verificacion invisible.
    const autonomo = mode.id === 'autonomo';
    let objective = null;
    if (body.objective !== undefined) {
      objective = readObjective(body.objective);
      if (body.objective && !objective) {
        return sendError(res, 400, 'Objetivo inválido: hace falta "goal" y al menos un criterio con "run" o "url".');
      }
      if (objective && !autonomo) {
        return sendError(res, 400, 'El objetivo con criterios solo corre en modo Autónomo: cambiá el modo o quitá el objetivo.');
      }
    } else if (autonomo) {
      objective = readObjective(session?.meta?.objective);
    }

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

    // Mencion explicita `@subagente`: se valida ANTES de abrir el SSE, porque una
    // vez abierto el stream ya no se puede responder 400. Si el id no existe se
    // avisa: el usuario espera que ese subagente corra, y si no, lo tomaria el
    // agente principal sin que se entere.
    const mencion = resolveMention(input, (id) => Boolean(findAgent(ctx, id, sessionCwd)));
    if (mencion?.desconocido) {
      const disponibles = enabledAgents(ctx, sessionCwd).map((agent) => `@${agent.id}`);
      return sendError(
        res,
        400,
        disponibles.length
          ? `No hay un subagente "${mencion.desconocido}". Habilitados: ${disponibles.join(', ')}.`
          : `No hay un subagente "${mencion.desconocido}" (no hay subagentes habilitados).`
      );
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
    ctx.runs.emit(sessionId, 'user', { content: input, channel: 'console' });

    let mcp = null;
    try {
      mcp = await ctx.getMcp(sessionCwd);
    } catch (error) {
      ctx.runs.emit(sessionId, 'warning', { message: `MCP: ${error?.message ?? error}` });
    }

    // Plugins del proyecto de la sesion (pueden estar deshabilitados).
    const projectPlugins = await ctx.getPlugins(sessionCwd);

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
      // Full autonomo: no hay humano mirando, asi que el formulario se responde
      // solo en vez de dejar el turno colgado 15 minutos. El modelo recibe la
      // instruccion explicita de decidir por su cuenta.
      if (ctx.isAutoApprove(sessionId)) {
        const answers = {};
        for (const q of questions ?? []) answers[q.id] = 'full autónomo: decidí vos';
        return { answers, auto: true };
      }
      const askId = randomUUID();
      ctx.runs.emit(sessionId, 'question', { askId, sessionId, title, questions });
      const result = await ctx.questions.ask(askId, { sessionId, title, questions });
      ctx.runs.emit(sessionId, 'question_answered', { askId, answers: result.answers, cancelled: !result.ok });
      return result;
    };
    const local = createTools({
      root: sessionCwd,
      // Los proyectos vecinos (la carpeta que contiene al workspace) se pueden
      // leer con permiso explicito: `read_outer`.
      outerRoot: path.dirname(sessionCwd),
      enabled,
      permissions: ctx.effectivePermissions(),
      writeExtensions: mode.writeExtensions,
      yes: autoApprove,
      onAsk,
      onQuestion,
      mcp,
      mcpMode: ctx.effectiveMcpMode(),
      mcpPinned: ctx.effectiveMcpPinned(),
      signal: ctx.runs.signal(sessionId),
      onImage: (req) => generateImage(ctx, req),
    });
    // En modo plan (solo lectura) no exponemos las tools de administración.
    const exposeAdmin = !mode.tools;
    const admin = ctx.agentTools;
    const emitAgent = (type, data, agentId = null) => ctx.runs.emit(sessionId, type, data, { agentId });
    const tasks = createSubagentTool(ctx, {
      sessionId,
      cwd: sessionCwd,
      outerRoot: path.dirname(sessionCwd),
      providerId,
      model,
      parentMode: mode,
      effort,
      agents: enabledAgents(ctx, sessionCwd),
      permissions: ctx.effectivePermissions(),
      mcp,
      mcpMode: ctx.effectiveMcpMode(),
      mcpPinned: ctx.effectiveMcpPinned(),
      signal: ctx.runs.signal(sessionId),
      exclude: [...admin.definitions.map((d) => d.function.name), ...projectPlugins.list().map((t) => t.name)],
      emit: emitAgent,
      // El subagente corre con los mismos permisos y presupuestos que el turno
      // padre: si hereda el auto-approve, escribe; si no, pregunta.
      autoApprove,
      onAsk,
      onQuestion,
      maxTokens: Number(body.maxTokens) || ctx.effectiveMaxTokens?.() || 0,
      maxDurationMs: Number(body.maxDurationMs) || ctx.effectiveMaxDurationMs?.() || 0,
      stallWarnMs: body.stallWarnMs ?? ctx.config.stallWarnMs,
      // Trabajos en segundo plano: el coordinador delega con `background: true` y
      // sigue conversando. `turn` cuenta los de este turno (`maxPerTurn`).
      jobs: ctx.jobs,
      turn: { count: 0 },
    });
    const approve = autoApprove ? async () => true : (name, args) => onAsk(name, args);
    const { definitions, execute } = combineToolset({
      local,
      admin,
      tasks,
      plugins: exposeAdmin ? projectPlugins : null,
      exposeAdmin,
      approve,
    });

    const { provider, config } = resolveProviderFor(ctx, providerId, {
      baseUrl: baseUrlOverride || ctx.providerSettings(providerId).baseUrl,
    });

    const userMessage = buildUserMessage(input, images, 'console');

    // Con mencion, el turno arranca con la orden explicita de delegar: va como
    // system para que no ensucie el historial (que se persiste tal cual).
    const mencionExtra = mencion?.agent ? [{ role: 'system', content: mentionDirective(mencion.agent, mencion.prompt) }] : [];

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
    // El ciclo de vida se arma por intento: el checkpointer sabe a qué intento del
    // objetivo pertenece cada escritura y el tracker junta los archivos tocados.
    const makeLifecycle = (attempt) =>
      combineLifecycle([
        createRulesInjector({ cwd: sessionCwd, patterns: ctx.config.rules ?? [] }),
        createCheckpointer(ctx, { sessionId, cwd: sessionCwd, turnId: userMessageId, attempt }),
        async (event) => (await ctx.getHooks(sessionCwd)).dispatch(event),
      ]);

    // El objetivo ya se validó arriba; acá solo queda persistirlo en la sesión.
    if (body.objective !== undefined) ctx.store.touchSession(sessionId, { meta: { objective } });

    (async () => {
      const startedAt = Date.now();
      const filtroTools = createFiltroTools();
      const partials = createPartialThrottle(300, (name, payload) => ctx.runs.emit(sessionId, name, payload));
      let toolCalls = 0;

      // Un intento = un turno del agente con su historial. En modo objetivo cada
      // intento suma el bloque del objetivo (y el informe del anterior).
      const runOnce = async ({ attempt = 1, report } = {}) => {
        const extra = objective ? buildAttemptMessages(objective, { attempt, report }) : [];
        // Los archivos que toca el intento alimentan la huella de no-progreso.
        const touched = createAttemptFiles();
        const onLifecycle = combineLifecycle([makeLifecycle(attempt), touched.lifecycle]);
        const result = await runAgent({
          provider,
          config,
          model,
          // El bloque de la mencion va siempre (si hay) y el del objetivo por
          // intento: los dos son system, no van al historial.
          messages: [...messages, ...mencionExtra, ...extra],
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

        const added = result.messages
          .slice(prefixLength + extra.length)
          .map((message) => ({ ...message, channel: 'console', ...(message.role === 'assistant' ? { mode: mode.id } : {}) }));
        // Cada intento persiste lo suyo: si uno posterior se corta, el anterior no
        // se pierde y el historial muestra el trabajo real.
        ctx.store.addMessages(sessionId, added);
        toolCalls += added.filter((message) => message.role === 'tool').length;
        // La huella de no-progreso necesita saber qué tocó este intento.
        return { ...result, files: touched.files() };
      };

      try {
        const stop = ctx.runs.signal(sessionId);
        let outcome;
        if (objective) {
          outcome = await runObjective({
            objective,
            ...objectiveBackoff(ctx.config),
            runAttempt: ({ attempt, report }) => runOnce({ attempt, report }),
            verify: createObjectiveVerifier({
              root: sessionCwd,
              approve,
              permissions: ctx.effectivePermissions(),
              signal: stop,
            }),
            signal: stop,
            onEvent(event) {
              partials.flush();
              if (event.type === 'verify') {
                ctx.runs.emit(sessionId, 'verify', {
                  attempt: event.attempt,
                  ok: event.ok,
                  results: event.results,
                });
              } else {
                ctx.runs.emit(sessionId, 'objective', {
                  phase: event.phase,
                  attempt: event.attempt,
                  attempts: event.attempts,
                  goal: event.goal,
                  report: event.report,
                });
              }
            },
          });
        } else {
          const single = await runOnce({});
          outcome = { stopReason: single.stopReason, lastRun: single, report: '', attempts: 1, results: [] };
        }
        const result = outcome.lastRun ?? {};
        const current = ctx.store.getSession(sessionId);
        const title =
          current && (!current.title || current.title === 'Nueva sesión') ? input.slice(0, 60) : undefined;
        ctx.store.touchSession(sessionId, { provider: providerId, model, title, meta: { mode: mode.id } });
        // La verificación se guarda como un mensaje propio (`name: 'objective'`): la
        // consola la dibuja como tarjeta al recargar. `liveHistory` lo excluye del
        // contexto del modelo (el informe ya viaja en la respuesta).
        const objectiveView = objective
          ? {
              goal: objective.goal,
              attempts: outcome.attempts,
              met: outcome.stopReason === 'objective_met',
              results: outcome.results,
            }
          : null;
        if (objectiveView) {
          ctx.store.addMessage(sessionId, {
            role: 'assistant',
            name: 'objective',
            mode: 'objective',
            content: JSON.stringify(objectiveView),
          });
        }
        const durationMs = Date.now() - startedAt;
        // Con objetivo, la respuesta final es el informe de verificacion: se agrega
        // a lo que dijo el modelo para que se lea que se midio y que no.
        const content = objective
          ? [result.content, outcome.report].filter(Boolean).join('\n\n')
          : result.content;
        if (outcome.stopReason === 'aborted')
          ctx.runs.emit(sessionId, 'aborted', { durationMs, toolCalls, say: fraseFin({ stopReason: 'aborted' }) });
        else
          ctx.runs.emit(sessionId, 'done', {
            sessionId,
            content,
            rounds: result.rounds ?? 0,
            stopReason: outcome.stopReason,
            // Por qué cortó cuando no se cumplió: intentos, no-progreso o presupuesto.
            reason: outcome.reason || undefined,
            // Se rindió: hace falta una decisión humana (la consola ofrece opciones).
            needsHuman: outcome.stopReason === 'gave_up',
            wrappedUp: result.wrappedUp === true,
            // Un objetivo cumplido no se "continua": ya esta verificado.
            continuable: outcome.stopReason !== 'end_turn' && outcome.stopReason !== 'objective_met',
            tokens: result.usage ?? null,
            toolCalls,
            durationMs,
            objective: objectiveView ?? undefined,
            say: fraseFin({ stopReason: outcome.stopReason, rounds: result.rounds, toolCalls, durationMs }),
          });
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
