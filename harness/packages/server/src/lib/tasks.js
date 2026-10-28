// Tool "task": el agente principal delega una subtarea a un subagente con
// contexto propio y un toolset acotado (solo lectura por defecto). Los eventos
// del subagente se emiten con `agentId` para que la consola los anide, y su
// resumen final se devuelve como resultado de la tool.

import { runAgent, createTools, resolveMode } from './core.js';
import { toolCallPayload, toolResultPayload } from './agentRun.js';

const SUBAGENT_PROMPT = [
  'Sos un subagente de Tamnora. Ejecutá de forma autónoma la tarea encomendada',
  'usando las herramientas disponibles y devolvé un resumen conciso y concreto de',
  'lo que encontraste o hiciste (archivos, hallazgos, decisiones). No pidas',
  'confirmaciones: si algo no es posible, explicalo en el resumen.',
].join(' ');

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

/**
 * Crea la tool `task` para una sesión/run y la función `execute`.
 * `emit(type, data, agentId)` persiste y difunde el evento (via RunManager).
 */
export function createSubagentTool(ctx, options) {
  const {
    sessionId,
    cwd,
    providerId,
    model,
    permissions = {},
    mcp = null,
    mcpMode = 'auto',
    mcpPinned = [],
    signal,
    exclude = [],
    emit,
    parentMode = null,
  } = options;

  const definitions = [
    definition(
      'task',
      'Delega una subtarea a un subagente con su propio contexto (solo lectura por defecto). Devolvé un prompt claro y autocontenido; el subagente responde con un resumen.',
      {
        description: { type: 'string', description: 'Título corto de la subtarea' },
        prompt: { type: 'string', description: 'Instrucción completa y autocontenida para el subagente' },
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

    const agentId = ctx.store.createAgent({ sessionId, kind: 'task', title: description, model });
    const mode = clampMode(resolveMode(args.mode ?? 'plan'), parentMode);
    emit('agent_start', { agentId, description, mode: mode.id, model }, agentId);

    const requested =
      Array.isArray(args.tools) && args.tools.length
        ? args.tools.filter((tool) => !exclude.includes(tool))
        : (mode.tools ?? undefined);
    const enabled = mode.tools ? requested.filter((tool) => mode.tools.includes(tool)) : requested;
    const local = createTools({
      root: cwd,
      enabled,
      permissions,
      writeExtensions: mode.writeExtensions,
      yes: false,
      mcp,
      mcpMode,
      mcpPinned,
      signal,
    });
    const basePrompt = await ctx.systemPromptFor(cwd);
    const messages = [
      { role: 'system', content: `${basePrompt}\n\n${SUBAGENT_PROMPT}\n\nTarea: ${description}` },
      { role: 'user', content: prompt },
    ];
    const { provider, config } = ctx.resolveProvider({
      ...ctx.providerSettings(providerId),
      apiKey: ctx.apiKeyFor(providerId),
    });

    try {
      const result = await runAgent({
        provider,
        config,
        model,
        messages,
        tools: local.definitions,
        execute: local.execute,
        redactExtra: ctx.secretExtra?.() ?? [],
        signal,
        maxRounds: ctx.config.agents?.maxRounds ?? 6,
        maxOutputTokens: ctx.config.agents?.maxOutputTokens ?? ctx.config.maxOutputTokens ?? 0,
        promptCaching: ctx.effectivePromptCaching?.() ?? ctx.config.promptCaching === true,
        onEvent(event) {
          if (event.type === 'text') emit('text', { full: event.full, agentId }, agentId);
          else if (event.type === 'reasoning') emit('reasoning', { full: event.full, agentId }, agentId);
          else if (event.type === 'tool_call') {
            emit('tool_call', { ...toolCallPayload(event), agentId }, agentId);
          } else if (event.type === 'tool_result') {
            emit('tool_result', { id: event.id, name: event.name, ...toolResultPayload(event), agentId }, agentId);
          }
        },
      });

      ctx.store.addMessages(
        sessionId,
        result.messages.slice(messages.length).map((message) => ({ ...message, agent_id: agentId }))
      );
      const summary = (result.content ?? '').trim() || '(sin resumen)';
      const status = result.stopReason === 'aborted' ? 'aborted' : 'done';
      ctx.store.finishAgent(agentId, { status, summary });
      emit('agent_end', { agentId, status, content: summary, rounds: result.rounds, tokens: result.usage ?? null }, agentId);
      return `Subagente "${description}" (${status}):\n\n${summary}`;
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
