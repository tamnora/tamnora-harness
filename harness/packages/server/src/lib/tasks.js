// Tool "task": el agente principal delega una subtarea a un subagente con
// contexto propio y un toolset acotado (solo lectura por defecto). Los eventos
// del subagente se emiten con `agentId` para que la consola los anide, y su
// resumen final se devuelve como resultado de la tool.
//
// Un subagente puede venir de una definicion del proyecto (`agents/*.md`): en
// ese caso aporta su propio modelo/proveedor, modo, tools, skills y esfuerzo.

import { runAgent, createTools, resolveMode, normalizeEffort, buildSubagentPrompt } from './core.js';
import { toolCallPayload, toolResultPayload } from './agentRun.js';
import { generateImage } from './imagegen.js';
import { skillsBlockFor } from './skills.js';

function definition(name, description, parameters, required = []) {
  return {
    type: 'function',
    function: { name, description, parameters: { type: 'object', properties: parameters, required } },
  };
}

/**
 * El modo del subagente nunca amplia el del padre: Plan solo puede delegar en
 * solo-lectura y Voz hereda su restriccion de extensiones, aunque el modelo
 * pida `mode: 'agent'`.
 */
function clampMode(requested, parentMode) {
  const parentTools = Array.isArray(parentMode?.tools) ? parentMode.tools : null;
  const tools = parentTools
    ? (requested.tools ?? [...parentTools]).filter((t) => parentTools.includes(t))
    : (requested.tools ?? null);
  const writeExtensions = parentMode?.writeExtensions ?? requested.writeExtensions;
  return { id: requested.id, tools, writeExtensions };
}

function intersect(list, allowed) {
  if (!Array.isArray(list) || !list.length) return null;
  const set = new Set(allowed);
  return list.filter((item) => set.has(item));
}

/**
 * Verdadero tolerante para los argumentos del modelo: el schema pide `boolean`,
 * pero muchos modelos mandan `"true"` o `1`. Misma lista que el frontmatter del
 * AGENT.md; lo que no se reconoce es `false`.
 */
function asBool(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  return ['true', '1', 'si', 'sí', 'yes', 'on'].includes(String(value ?? '').trim().toLowerCase());
}

/**
 * Techo de rondas del subagente.
 *
 * Ojo con el `0`: `parseAgentMarkdown` normaliza "no declarado" a `0` y
 * `writeAgentFile` solo escribe el campo cuando es mayor que cero, asi que un `0`
 * en el AGENT.md NO significa "sin tope", significa "no lo declare". En cambio,
 * `config.agents.maxRounds` si admite `0` como "sin limite", igual que `runAgent`.
 */
function resolveMaxRounds(declared, configured) {
  const spec = Number(declared);
  if (Number.isFinite(spec) && spec > 0) return Math.round(spec);
  if (configured === undefined || configured === null) return 6;
  const config = Number(configured);
  if (Number.isFinite(config) && config >= 0) return Math.round(config);
  return 6;
}

/**
 * Por que se corto el subagente. Un corte no es un fallo, pero tampoco es un
 * "done" limpio: si no se dice, el padre y el usuario creen que termino solo.
 */
const CUT_REASONS = {
  max_rounds: 'se cortó por el tope de rondas',
  no_progress: 'se cortó por no-progreso',
  budget: 'se cortó por presupuesto',
};

/**
 * Crea la tool `task` para una sesión/run y la función `execute`.
 * `emit(type, data, agentId)` persiste y difunde el evento (via RunManager).
 * `agents` es el catálogo de subagentes habilitados del workspace.
 */
export function createSubagentTool(ctx, options) {
  const {
    sessionId,
    cwd,
    providerId,
    model,
    effort = '',
    permissions = {},
    mcp = null,
    mcpMode = 'auto',
    mcpPinned = [],
    signal,
    exclude = [],
    outerRoot,
    emit,
    parentMode = null,
    agents = [],
    // Permisos: el subagente se maneja como el turno padre. Sin esto todo permiso
    // `ask` caia en `deny` (registry.js), asi que un subagente con escritura
    // reportaba "no pude" cuando en realidad el harness le habia dicho que no.
    autoApprove = false,
    onAsk = null,
    onQuestion = null,
    maxTokens = 0,
    maxDurationMs = 0,
    stallWarnMs = 90000,
    // Trabajos en segundo plano (`docs/coordinador.md`): el gestor aplica los
    // topes y guarda el `AbortController` de cada job. Sin `jobs` no hay background.
    jobs = null,
    // Contador de jobs creados en este turno (`{ count }`), para `maxPerTurn`.
    turn = null,
  } = options;

  const available = new Map(agents.map((agent) => [agent.id, agent]));
  const agentParam = {
    type: 'string',
    description: available.size
      ? `Id del subagente (ver el catálogo del system prompt): ${[...available.keys()].join(', ')}`
      : 'Id del subagente (no hay subagentes definidos)',
  };
  if (available.size) agentParam.enum = [...available.keys()];

  const definitions = [
    definition(
      'task',
      'Delega una subtarea a un subagente con su propio contexto. Si hay subagentes definidos, elegí uno con "agent"; si no, se crea uno ad-hoc de solo lectura. Devolvé un prompt claro y autocontenido; el subagente responde con un resumen.',
      {
        description: { type: 'string', description: 'Título corto de la subtarea' },
        prompt: { type: 'string', description: 'Instrucción completa y autocontenida para el subagente' },
        agent: agentParam,
        mode: { type: 'string', enum: ['plan', 'agent'], description: 'plan (solo lectura, default) o agent' },
        tools: { type: 'array', items: { type: 'string' }, description: 'Limitar las tools del subagente' },
        background: {
          type: 'boolean',
          description:
            'true = corre en segundo plano y devuelve el id al instante (seguís conversando mientras trabaja; el resumen queda en la sesión). Si lo omitís, manda lo que declare el AGENT.md del subagente. Hay topes de trabajos activos.',
        },
      },
      ['prompt']
    ),
  ];

  const handles = (name) => name === 'task';

  async function execute(name, args = {}) {
    if (!handles(name)) return `Herramienta desconocida: ${name}`;
    const prompt = String(args.prompt ?? args.task ?? '').trim();
    const description = String(args.description ?? prompt).slice(0, 80).trim() || 'subtarea';
    if (!prompt) return 'La subtarea necesita "prompt".';

    const wanted = String(args.agent ?? '').trim();
    const spec = wanted ? available.get(wanted) : null;
    if (wanted && !spec) {
      const ids = [...available.keys()].join(', ');
      return ids ? `No existe el subagente "${wanted}". Disponibles: ${ids}.` : 'No hay subagentes definidos.';
    }

    const subProviderId = spec?.provider || providerId;
    const subModel = spec?.model || model;
    const subEffort = normalizeEffort(spec?.effort) || normalizeEffort(effort);
    const rawMode = resolveMode(spec?.mode || args.mode || 'plan');
    const mode = clampMode(rawMode, parentMode);

    // Precedencia: tools de la definicion > tools pedidas > tools del modo.
    const declared = Array.isArray(spec?.tools) && spec.tools.length ? spec.tools : null;
    const requested = declared ?? (Array.isArray(args.tools) && args.tools.length ? args.tools : (mode.tools ?? undefined));
    let enabled = requested ? requested.filter((tool) => !exclude.includes(tool)) : undefined;
    if (enabled && mode.tools) enabled = intersect(enabled, mode.tools) ?? [];
    else if (!enabled && mode.tools) enabled = [...mode.tools];
    if (!enabled) enabled = undefined;

    // Un job en segundo plano necesita su lugar: si el tope no da, no se crea
    // nada y el modelo recibe el motivo para explicarselo al usuario.
    // `background: true` en el AGENT.md es el default de ese subagente; lo que
    // diga la llamada manda (`docs/coordinador.md`).
    const background =
      args.background === undefined || args.background === null ? spec?.background === true : asBool(args.background);
    const writable = !Array.isArray(mode.tools) || mode.tools.includes('write');
    if (background) {
      if (!jobs) return 'Los trabajos en segundo plano no están disponibles en este contexto.';
      const verdict = jobs.canStart({ sessionId, turn, cwd, writable });
      if (!verdict.ok) return `No se pudo lanzar el trabajo: ${verdict.reason}`;
    }

    const title = spec ? spec.name || spec.id : description;
    const agentId = ctx.store.createAgent({
      sessionId,
      kind: 'task',
      title,
      model: subModel,
      background,
      meta: { agent: spec?.id ?? null, mode: mode.id, cwd, tools: enabled ?? null },
    });
    emit('agent_start', { agentId, description, mode: mode.id, model: subModel, agent: spec?.id ?? null }, agentId);

    const local = createTools({
      root: cwd,
      outerRoot,
      enabled,
      permissions,
      writeExtensions: mode.writeExtensions,
      yes: autoApprove,
      onAsk: onAsk ?? undefined,
      onQuestion: onQuestion ?? undefined,
      mcp,
      mcpMode,
      mcpPinned,
      signal,
      onImage: (req) => generateImage(ctx, req),
    });
    // Un subagente con skills declaradas ve solo esas skills (arbol de contexto
    // acotado); sin declaracion hereda el bloque general.
    const skillsText = spec ? skillsBlockFor(ctx, spec.skills, cwd) : undefined;
    const basePrompt = await ctx.systemPromptFor(cwd, {
      skillsText: spec ? skillsText : undefined,
      agentsText: '',
      // Un subagente no tiene las tools de administracion: no hay que
      // anunciarle que puede instalar MCPs o skills.
      capabilityText: '',
    });
    const systemPrompt = buildSubagentPrompt(
      {
        id: spec?.id ?? 'task',
        name: spec?.name ?? description,
        description: spec?.description ?? '',
        body: spec?.body ?? '',
      },
      { basePrompt }
    );
    const messages = [
      { role: 'system', content: `${systemPrompt}\n\nTarea: ${description}` },
      { role: 'user', content: prompt },
    ];
    const { provider, config } = ctx.resolveProvider({
      ...ctx.providerSettings(subProviderId),
      apiKey: ctx.apiKeyFor(subProviderId),
    });

    // Un turno del subagente, igual para el sincrono y para el job: cambia el
    // signal (el del turno padre o el propio del job) y el tope de tiempo.
    const runSubagent = async (runSignal, { isJob = false } = {}) => {
      try {
        const result = await runAgent({
          provider,
          config,
          model: subModel,
          messages,
          tools: local.definitions,
          execute: local.execute,
          redactExtra: ctx.secretExtra?.() ?? [],
          signal: runSignal,
          maxRounds: resolveMaxRounds(spec?.maxRounds, ctx.config.agents?.maxRounds),
          maxTokens,
          // Un job tiene su propio tope de tiempo: no puede quedar colgado toda la noche.
          maxDurationMs: isJob ? maxDurationMs || jobs.limits.maxDurationMs : maxDurationMs,
          stallWarnMs,
          maxOutputTokens: ctx.config.agents?.maxOutputTokens ?? ctx.config.maxOutputTokens ?? 0,
          promptCaching: ctx.effectivePromptCaching?.() ?? ctx.config.promptCaching === true,
          reasoningEffort: subEffort,
          onEvent(event) {
            if (event.type === 'text') emit('text', { full: event.full, agentId }, agentId);
            else if (event.type === 'reasoning') emit('reasoning', { full: event.full, agentId }, agentId);
            else if (event.type === 'tool_call') {
              emit('tool_call', { ...toolCallPayload(event), agentId }, agentId);
            } else if (event.type === 'tool_result') {
              emit('tool_result', { id: event.id, name: event.name, ...toolResultPayload(event), agentId }, agentId);
            }
            // Sin esto un subagente colgado (90 s sin output) o reintentando no
            // avisaba nada: la consola mostraba una tarjeta quieta.
            else if (event.type === 'stall') emit('stall', { ...event, agentId }, agentId);
            else if (event.type === 'retry') emit('retry', { ...event, agentId }, agentId);
          },
        });

        ctx.store.addMessages(
          sessionId,
          result.messages.slice(messages.length).map((message) => ({ ...message, agent_id: agentId }))
        );
        const summary = (result.content ?? '').trim() || '(sin resumen)';
        const stopReason = String(result.stopReason ?? '');
        const status = stopReason === 'aborted' ? 'aborted' : 'done';
        const reason = CUT_REASONS[stopReason] ?? '';
        ctx.store.finishAgent(agentId, { status, summary, stopReason: stopReason || null, tokens: result.usage ?? null });
        emit(
          'agent_end',
          {
            agentId,
            status,
            reason,
            stopReason,
            wrappedUp: Boolean(result.wrappedUp),
            rounds: result.rounds,
            content: summary,
            tokens: result.usage ?? null,
          },
          agentId
        );
        // Un corte se dice: sin esto el padre recibe un "done" y da por bueno un
        // trabajo que quedo a medias.
        const corte = reason ? ` — ${reason} a las ${result.rounds} rondas` : '';
        return {
          text: `Subagente "${description}" (${status}${corte}):\n\n${summary}`,
          status,
          summary,
          stopReason: stopReason || null,
        };
      } catch (error) {
        const status = error?.name === 'AbortError' ? 'aborted' : 'error';
        const message = String(error?.message ?? error);
        ctx.store.finishAgent(agentId, { status, summary: message, stopReason: status });
        emit('agent_end', { agentId, status, content: message }, agentId);
        return {
          text: `Subagente "${description}" falló (${status}): ${message}`,
          status,
          summary: message,
          stopReason: status,
        };
      }
    };

    if (!background) {
      const out = await runSubagent(signal);
      return out.text;
    }

    // Job en segundo plano: se devuelve el id ya y el trabajo sigue solo, con su
    // propio signal (si heredara el del turno padre, cerrar la ronda lo mataria).
    const job = jobs.start({
      sessionId,
      agentId,
      title,
      agent: spec?.id ?? null,
      model: subModel,
      mode: mode.id,
      cwd,
      writable,
      turn,
    });
    void (async () => {
      try {
        const out = await runSubagent(job.controller.signal, { isJob: true });
        finishJob({ ctx, jobs, sessionId, agentId, description, out });
      } catch (error) {
        // Ultimo recurso: el job siempre libera su lugar, aunque falle el cierre.
        const message = String(error?.message ?? error);
        emit('agent_end', { agentId, status: 'error', content: message }, agentId);
        jobs.finish(agentId, { status: 'error', stopReason: 'error' });
      }
    })();
    const activos = jobs.activeFor(sessionId).length;
    const tope = jobs.limits.maxActive || 'sin tope';
    return `Trabajo "${description}" iniciado en segundo plano (id ${String(agentId).slice(0, 8)}, agente ${spec?.id ?? 'ad-hoc'}, modo ${mode.id}). Podés seguir conversando: el resumen de este trabajo queda en la conversación cuando termine. Trabajos activos en la sesión: ${activos}/${tope}.`;
  }

  return { definitions, handles, execute };
}

/**
 * Cierra un job en segundo plano: guarda el resumen como mensaje de la sesion
 * (el coordinador lo ve en su proximo turno, y la consola lo muestra), poda sus
 * eventos efimeros y avisa al gestor para liberar el lugar (`job_end`).
 */
function finishJob({ ctx, jobs, sessionId, agentId, description, out }) {
  const status = out?.status ?? 'done';
  const detalle = out?.stopReason === 'aborted' ? ' · detenido' : '';
  try {
    ctx.store.addMessage(sessionId, {
      role: 'assistant',
      content: `Trabajo "${description}" — ${status}${detalle}\n\n${out?.summary ?? ''}`.trim(),
      name: 'job',
      agent_id: agentId,
    });
  } catch {
    /* si la base ya no acepta escrituras, el job igual libera su lugar */
  }
  try {
    ctx.store.clearAgentEvents(agentId);
  } catch {
    /* nada: son eventos efimeros */
  }
  jobs.finish(agentId, { status, stopReason: out?.stopReason ?? null });
  // Auto-turno del coordinador: el agente retoma la palabra y le cuenta a la
  // persona que paso (`docs/coordinador.md`, tanda 3). Va por `ctx` para no
  // importar `jobReport.js` (que a su vez usa `createSubagentTool` de aca).
  Promise.resolve()
    .then(() =>
      ctx.reportJobTurn?.({
        sessionId,
        title: description,
        status,
        summary: out?.summary ?? '',
        stopReason: out?.stopReason ?? null,
        agentId,
      })
    )
    .catch((error) => {
      process.stderr.write(`tamnora: no se pudo avisar del trabajo terminado: ${error?.message ?? error}\n`);
    });
}
