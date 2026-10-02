import { readJson, sendJson, sendError } from '../lib/http.js';
import {
  SKILL_ID_PATTERN,
  skillsView,
  findSkill,
  writeSkill,
  removeSkill,
  setSkillEnabled,
} from '../lib/skills.js';

export function registerSkills(route, ctx) {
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
