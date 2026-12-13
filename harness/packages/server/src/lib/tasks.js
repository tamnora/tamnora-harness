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

    const title = spec ? spec.name || spec.id : description;
    const agentId = ctx.store.createAgent({ sessionId, kind: 'task', title, model: subModel });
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

    try {
      const result = await runAgent({
        provider,
        config,
        model: subModel,
        messages,
        tools: local.definitions,
        execute: local.execute,
        redactExtra: ctx.secretExtra?.() ?? [],
        signal,
        maxRounds: resolveMaxRounds(spec?.maxRounds, ctx.config.agents?.maxRounds),
        maxTokens,
        maxDurationMs,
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
      ctx.store.finishAgent(agentId, { status, summary });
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
      return `Subagente "${description}" (${status}${corte}):\n\n${summary}`;
    } catch (error) {
      const status = error?.name === 'AbortError' ? 'aborted' : 'error';
      const message = String(error?.message ?? error);
      ctx.store.finishAgent(agentId, { status, summary: message });
      emit('agent_end', { agentId, status, content: message }, agentId);
      return `Subagente "${description}" falló (${status}): ${message}`;
    }
  }

  return { definitions, handles, execute };
}
