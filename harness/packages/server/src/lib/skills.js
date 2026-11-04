import path from 'node:path';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { homeDir, loadSkills, mergeSkills, buildSkillsPrompt, buildSkillsIndex } from './core.js';

export const SKILL_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

/** Skill roots, lowest priority first: casa skills, then the workspace's. */
export function skillRoots(cwd) {
  return [path.join(homeDir(), 'skills'), path.join(cwd, '.tamnora', 'skills')];
}

export function allSkills(cwd) {
  const home = path.join(homeDir(), 'skills');
  return mergeSkills(skillRoots(cwd).map((root) => loadSkills(root).map((s) => ({ ...s, root, home: root === home }))));
}

function disabledIds(store) {
  const raw = store.getSetting('disabledSkills');
  return new Set(Array.isArray(raw) ? raw.map(String) : []);
}

export function skillsView(ctx) {
  const disabled = disabledIds(ctx.store);
  return allSkills(ctx.cwd).map((s) => ({
    id: s.id,
    name: s.name || s.id,
    description: s.description || '',
    when: s.when || '',
    enabled: !disabled.has(s.id),
    removable: Boolean(s.home),
  }));
}

export function findSkill(ctx, id) {
  return allSkills(ctx.cwd).find((s) => s.id === id) ?? null;
}

export function enabledSkills(ctx) {
  const disabled = disabledIds(ctx.store);
  return allSkills(ctx.cwd)
    .filter((s) => !disabled.has(s.id))
    .map((s) => ({ id: s.id, name: s.name || s.id, description: s.description, when: s.when, body: s.body }));
}

export function skillsPrompt(ctx) {
  return buildSkillsPrompt(enabledSkills(ctx));
}

/** Índice compacto de skills (para carga on-demand con la tool `skill`). */
export function skillsIndexPrompt(ctx) {
  return buildSkillsIndex(enabledSkills(ctx));
}

/** Bloque de skills según `config.skills.mode`: `lazy` (default) o `eager`. */
export function skillsBlock(ctx) {
  const eager = ctx.config?.skills?.mode === 'eager';
  return eager ? skillsPrompt(ctx) : skillsIndexPrompt(ctx);
}

/**
 * Bloque de skills acotado a las que declara un subagente. `ids === null`
 * significa "sin restricción" (todas las habilitadas); un array vacío no
 * inyecta skills.
 */
export function skillsBlockFor(ctx, ids = null) {
  if (!Array.isArray(ids)) return skillsBlock(ctx);
  const wanted = new Set(ids.map(String));
  const selected = enabledSkills(ctx).filter((skill) => wanted.has(skill.id));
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
  await rm(path.join(homeDir(), 'skills', id), { recursive: true, force: true });
}

export function setSkillEnabled(store, id, enabled) {
  const current = new Set(Array.isArray(store.getSetting('disabledSkills')) ? store.getSetting('disabledSkills') : []);
  if (enabled) current.delete(id);
  else current.add(id);
  store.setSetting('disabledSkills', [...current]);
}
