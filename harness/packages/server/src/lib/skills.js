import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { homeDir, loadSkills, mergeSkills, buildSkillsPrompt, buildSkillsIndex } from './core.js';
import {
  DEFINITION_ID_PATTERN,
  allDefinitions,
  disabledDefinitionIds,
  removeDefinition,
  setDefinitionEnabled,
} from './definitions.js';

export const SKILL_ID_PATTERN = DEFINITION_ID_PATTERN;

export function allSkills(cwd) {
  return allDefinitions(cwd, { kind: 'skills', load: loadSkills, merge: mergeSkills });
}

export function skillsView(ctx, cwd = ctx.cwd) {
  const disabled = disabledDefinitionIds(ctx.store, 'skills');
  return allSkills(cwd).map((s) => ({
    id: s.id,
    name: s.name || s.id,
    description: s.description || '',
    when: s.when || '',
    enabled: !disabled.has(s.id),
    removable: Boolean(s.home),
  }));
}

export function findSkill(ctx, id, cwd = ctx.cwd) {
  return allSkills(cwd).find((s) => s.id === id) ?? null;
}

export function enabledSkills(ctx, cwd = ctx.cwd) {
  const disabled = disabledDefinitionIds(ctx.store, 'skills');
  return allSkills(cwd)
    .filter((s) => !disabled.has(s.id))
    .map((s) => ({ id: s.id, name: s.name || s.id, description: s.description, when: s.when, body: s.body }));
}

export function skillsPrompt(ctx, cwd = ctx.cwd) {
  return buildSkillsPrompt(enabledSkills(ctx, cwd));
}

/** Índice compacto de skills (para carga on-demand con la tool `skill`). */
export function skillsIndexPrompt(ctx, cwd = ctx.cwd) {
  return buildSkillsIndex(enabledSkills(ctx, cwd));
}

/** Bloque de skills según `config.skills.mode`: `lazy` (default) o `eager`. */
export function skillsBlock(ctx, cwd = ctx.cwd) {
  const eager = ctx.config?.skills?.mode === 'eager';
  return eager ? skillsPrompt(ctx, cwd) : skillsIndexPrompt(ctx, cwd);
}

/**
 * Bloque de skills acotado a las que declara un subagente. `ids === null`
 * significa "sin restricción" (todas las habilitadas); un array vacío no
 * inyecta skills.
 */
export function skillsBlockFor(ctx, ids = null, cwd = ctx.cwd) {
  if (!Array.isArray(ids)) return skillsBlock(ctx, cwd);
  const wanted = new Set(ids.map(String));
  const selected = enabledSkills(ctx, cwd).filter((skill) => wanted.has(skill.id));
  if (!selected.length) return '';
  return ctx.config?.skills?.mode === 'eager' ? buildSkillsPrompt(selected) : buildSkillsIndex(selected);
}

export async function writeSkill(id, { name, description, when, body }) {
  const dir = path.join(homeDir(), 'skills', id);
  await mkdir(dir, { recursive: true });
  const lines = ['---', `name: ${name || id}`];
  if (description) lines.push(`description: ${description}`);
  if (when) lines.push(`when: ${when}`);
  lines.push('---', '', String(body ?? '').trim(), '');
  await writeFile(path.join(dir, 'SKILL.md'), lines.join('\n'), 'utf8');
  return dir;
}

export async function removeSkill(id) {
  await removeDefinition('skills', id);
}

export function setSkillEnabled(store, id, enabled) {
  setDefinitionEnabled(store, 'skills', id, enabled);
}
