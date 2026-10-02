import path from 'node:path';
import { homeDir, parseSkillRef, fetchSkillFromGithub, writeSkillFiles } from '../lib/core.js';
import { readJson, sendJson, sendError } from '../lib/http.js';
import {
  SKILL_ID_PATTERN,
  skillsView,
  findSkill,
  writeSkill,
  removeSkill,
  setSkillEnabled,
} from '../lib/skills.js';

function sanitizeId(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

export function registerSkills(route, ctx) {
  route('POST', '/api/skills/import', async ({ req, res }) => {
    const body = await readJson(req);
    const ref = parseSkillRef(body.ref ?? body.url ?? body.id);
    if (!ref) {
      return sendError(res, 400, 'Pegá una URL de skills.sh (https://skills.sh/owner/repo/skill) o un id owner/repo/skill.');
    }
    let remote;
    try {
      remote = await fetchSkillFromGithub(ref);
    } catch (error) {
      return sendError(res, 502, `No se pudo importar desde GitHub: ${error.message}`);
    }
    const id = sanitizeId(remote.slug || ref.slug || ref.repo);
    if (!SKILL_ID_PATTERN.test(id)) return sendError(res, 502, 'No se pudo derivar un id de skill válido.');
    try {
      await writeSkillFiles(path.join(homeDir(), 'skills', id), remote.files);
    } catch (error) {
      return sendError(res, 500, `No se pudo escribir la skill: ${error.message}`);
    }
    setSkillEnabled(ctx.store, id, true);
    sendJson(res, 200, { installed: id, source: remote.source, skills: skillsView(ctx) });
  });

  route('GET', '/api/skills', ({ res }) => {
    sendJson(res, 200, { skills: skillsView(ctx) });
  });

  route('GET', '/api/skills/:id', ({ res, params }) => {
    const skill = findSkill(ctx, params.id);
    if (!skill) return sendError(res, 404, 'Skill no encontrada.');
    sendJson(res, 200, {
      skill: {
        id: skill.id,
        name: skill.name || skill.id,
        description: skill.description || '',
        when: skill.when || '',
        body: skill.body,
        removable: Boolean(skill.home),
      },
    });
  });

  route('PUT', '/api/skills/:id', async ({ req, res, params }) => {
    const id = String(params.id);
    if (!SKILL_ID_PATTERN.test(id)) return sendError(res, 400, 'Id de skill inválido (a-z, 0-9, - y _).');
    const body = await readJson(req);
    if (!String(body.body ?? '').trim()) return sendError(res, 400, 'La skill necesita un cuerpo.');
    await writeSkill(id, {
      name: body.name,
      description: body.description,
      when: body.when,
      body: body.body,
    });
    sendJson(res, 200, { skills: skillsView(ctx) });
  });

  route('DELETE', '/api/skills/:id', async ({ res, params }) => {
    const skill = findSkill(ctx, params.id);
    if (!skill) return sendError(res, 404, 'Skill no encontrada.');
    if (!skill.home) return sendError(res, 400, 'Esa skill vive en el workspace y no se borra desde acá.');
    await removeSkill(skill.id);
    setSkillEnabled(ctx.store, skill.id, true);
    sendJson(res, 200, { skills: skillsView(ctx) });
  });

  route('POST', '/api/skills/:id/toggle', async ({ res, params }) => {
    const skill = findSkill(ctx, params.id);
    if (!skill) return sendError(res, 404, 'Skill no encontrada.');
    const enabled = !skillsView(ctx).find((s) => s.id === skill.id)?.enabled;
    setSkillEnabled(ctx.store, skill.id, enabled);
    sendJson(res, 200, { id: skill.id, enabled, skills: skillsView(ctx) });
  });
}
