import path from 'node:path';
import { rm } from 'node:fs/promises';
import {
  homeDir,
  loadAgents,
  mergeAgents,
  buildAgentsIndex,
  writeAgentFile,
} from './core.js';

export const AGENT_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

/** Agent roots, lowest priority first: casa agents, then the workspace's. */
export function agentRoots(cwd) {
  return [path.join(homeDir(), 'agents'), path.join(cwd, '.tamnora', 'agents')];
}

export function allAgents(cwd) {
  const home = path.join(homeDir(), 'agents');
  return mergeAgents(agentRoots(cwd).map((root) => loadAgents(root).map((a) => ({ ...a, root, home: root === home }))));
}

function disabledIds(store) {
  const raw = store.getSetting('disabledAgents');
  return new Set(Array.isArray(raw) ? raw.map(String) : []);
}

export function agentsView(ctx) {
  const disabled = disabledIds(ctx.store);
  return allAgents(ctx.cwd).map((agent) => ({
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

export function findAgent(ctx, id) {
  return allAgents(ctx.cwd).find((agent) => agent.id === id) ?? null;
}

export function enabledAgents(ctx) {
  const disabled = disabledIds(ctx.store);
  return allAgents(ctx.cwd).filter((agent) => !disabled.has(agent.id));
}

export function agentsIndexPrompt(ctx) {
  return buildAgentsIndex(enabledAgents(ctx));
}

export async function writeAgent(id, data) {
  const dir = path.join(homeDir(), 'agents', String(id));
  await writeAgentFile(dir, { ...data, id });
  return dir;
}

export async function removeAgent(id) {
  await rm(path.join(homeDir(), 'agents', String(id)), { recursive: true, force: true });
}

export function setAgentEnabled(store, id, enabled) {
  const current = new Set(Array.isArray(store.getSetting('disabledAgents')) ? store.getSetting('disabledAgents') : []);
  if (enabled) current.delete(id);
  else current.add(id);
  store.setSetting('disabledAgents', [...current]);
}
