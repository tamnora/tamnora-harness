import path from 'node:path';
import { homeDir, loadAgents, mergeAgents, buildAgentsIndex, writeAgentFile } from './core.js';
import {
  DEFINITION_ID_PATTERN,
  allDefinitions,
  disabledDefinitionIds,
  removeDefinition,
  setDefinitionEnabled,
} from './definitions.js';

export const AGENT_ID_PATTERN = DEFINITION_ID_PATTERN;

export function allAgents(cwd) {
  return allDefinitions(cwd, { kind: 'agents', load: loadAgents, merge: mergeAgents });
}

export function agentsView(ctx, cwd = ctx.cwd) {
  const disabled = disabledDefinitionIds(ctx.store, 'agents');
  return allAgents(cwd).map((agent) => ({
    id: agent.id,
    name: agent.name || agent.id,
    description: agent.description || '',
    model: agent.model || '',
    provider: agent.provider || '',
    mode: agent.mode || '',
    effort: agent.effort || '',
    maxRounds: agent.maxRounds || 0,
    background: Boolean(agent.background),
    tools: agent.tools,
    skills: agent.skills,
    enabled: !disabled.has(agent.id),
    removable: Boolean(agent.home),
  }));
}

export function findAgent(ctx, id, cwd = ctx.cwd) {
  return allAgents(cwd).find((agent) => agent.id === id) ?? null;
}

export function enabledAgents(ctx, cwd = ctx.cwd) {
  const disabled = disabledDefinitionIds(ctx.store, 'agents');
  return allAgents(cwd).filter((agent) => !disabled.has(agent.id));
}

export function agentsIndexPrompt(ctx, cwd = ctx.cwd) {
  const index = buildAgentsIndex(enabledAgents(ctx, cwd));
  const limits = ctx.jobs?.limits;
  // El coordinador sabe que puede delegar en segundo plano y cual es su tope
  // antes de pedirlo (ver `docs/coordinador.md`).
  const background = limits
    ? [
        'Para trabajo largo podés delegar en segundo plano con `task({ prompt: "...", background: true })` (con `agent` si querés un subagente del catálogo): devuelve el id al instante, seguís conversando y el resumen del trabajo queda en la conversación cuando termina.',
        `Topes de trabajos: ${limits.maxActive || 'sin tope'} activos por sesión y ${limits.maxPerTurn || 'sin tope'} por turno. Si se alcanza un tope, esperá a que terminen o pedile a la persona que detenga alguno.`,
      ]
    : [];
  return [index, ...background].filter(Boolean).join('\n');
}

export async function writeAgent(id, data) {
  const dir = path.join(homeDir(), 'agents', String(id));
  await writeAgentFile(dir, { ...data, id });
  return dir;
}

export async function removeAgent(id) {
  await removeDefinition('agents', id);
}

export function setAgentEnabled(store, id, enabled) {
  setDefinitionEnabled(store, 'agents', id, enabled);
}
