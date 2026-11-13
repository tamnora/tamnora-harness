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
  return buildAgentsIndex(enabledAgents(ctx, cwd));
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
