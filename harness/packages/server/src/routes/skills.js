import path from 'node:path';
import {
  homeDir,
  parseSkillRef,
  fetchSkillFromGithub,
  searchSkillsGithub,
  writeSkillFiles,
  SKILLS_CATALOG,
  skillCatalogEntry,
  envValue,
} from '../lib/core.js';
import { readJson, sendJson, sendError } from '../lib/http.js';
import { resolveExistingDir } from '../lib/workspace.js';
import { runAutoskill, summarizeOutput } from '../lib/autoskill.js';
import {
  SKILL_ID_PATTERN,
  allSkills,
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

  route('GET', '/api/skills', ({ res, query }) => {
    const cwd = query.get('cwd') || ctx.cwd;
    sendJson(res, 200, { skills: skillsView(ctx, cwd) });
  });

  // autoskills.sh: no es una API, es un CLI de npm. Se corre en la carpeta de la
  // sesion y se devuelve su salida. Sin `yes` va con `--dry-run`, asi el primer
  // paso siempre muestra que instalaria antes de escribir nada.
  route('POST', '/api/autoskill', async ({ req, res, query }) => {
    const body = await readJson(req).catch(() => ({}));
    const cwd = query.get('cwd') || body.cwd || ctx.cwd;
    let root;
    try {
      root = resolveExistingDir(cwd);
    } catch (error) {
      return sendError(res, 400, error.message);
    }
    const yes = body.yes === true;
    const result = runAutoskill({ cwd: root, dryRun: !yes, yes });
    if (!result.ok) {
      return sendJson(res, 502, { error: result.error, output: summarizeOutput(result.salida) });
    }
    const skills = skillsView(ctx, root);
    sendJson(res, 200, {
      dryRun: !yes,
      installed: skills.length,
      output: summarizeOutput(result.salida),
      skills,
    });
  });

  route('GET', '/api/skills/catalog', ({ res }) => {
    sendJson(res, 200, {
      catalog: SKILLS_CATALOG.map((entry) => ({
        id: entry.id,
        name: entry.name,
        description: entry.description ?? '',
        when: entry.when ?? '',
        installed: Boolean(findSkill(ctx, entry.id)),
      })),
    });
  });

  route('GET', '/api/skills/search', async ({ res, query }) => {
    const q = String(query.get('q') ?? '').trim();
    if (!q) return sendJson(res, 200, { results: [] });
    let results;
    try {
      results = await searchSkillsGithub(q, { token: envValue(['GITHUB_TOKEN', 'GH_TOKEN']) });
    } catch (error) {
      return sendError(res, 502, `No pude buscar en GitHub: ${error.message}`);
    }
    const installed = new Set(allSkills(ctx.cwd).map((s) => s.id));
    sendJson(res, 200, { results: results.map((r) => ({ ...r, installed: installed.has(r.slug || r.repo) })) });
  });

  /** Instala una skill del catalogo (queda deshabilitada hasta que la prendan). */
  route('POST', '/api/skills', async ({ req, res }) => {
    const body = await readJson(req);
    const entry = skillCatalogEntry(String(body.id ?? ''));
    if (!entry) return sendError(res, 404, 'Esa skill no está en el catálogo.');
    const id = sanitizeId(entry.id);
    if (!SKILL_ID_PATTERN.test(id)) return sendError(res, 500, 'Id de skill inválido.');
    await writeSkill(id, { name: entry.name, description: entry.description, when: entry.when, body: entry.body });
    setSkillEnabled(ctx.store, id, false);
    sendJson(res, 200, { installed: id, skills: skillsView(ctx) });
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
