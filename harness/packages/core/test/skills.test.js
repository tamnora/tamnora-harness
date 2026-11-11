import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseSkillMarkdown, loadSkills, mergeSkills, buildSkillsPrompt, buildSkillsIndex } from '../src/skills/index.js';
import { parseSkillRef, resolveSkillDir, fetchSkillFromGithub } from '../src/skills/remote.js';
import { SKILLS_CATALOG, skillCatalogEntry } from '../src/skills/catalog.js';

test('parseSkillMarkdown reads frontmatter and body', () => {
  const parsed = parseSkillMarkdown(
    '---\nname: Revisar PR\ndescription: Revisa cambios\nwhen: al abrir un PR\n---\n\n# Pasos\n1. Mirá el diff.',
    'revisar-pr'
  );
  assert.equal(parsed.name, 'Revisar PR');
  assert.equal(parsed.description, 'Revisa cambios');
  assert.equal(parsed.when, 'al abrir un PR');
  assert.match(parsed.body, /Mirá el diff/);

  const plain = parseSkillMarkdown('Solo un cuerpo.', 'x');
  assert.equal(plain.name, 'x');
  assert.equal(plain.body, 'Solo un cuerpo.');
});

test('loadSkills scans a root and mergeSkills lets later roots win', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'tamnora-skills-'));
  await mkdir(path.join(home, 'demo'));
  await writeFile(path.join(home, 'demo', 'SKILL.md'), '---\nname: Demo\n---\nCuerpo casa.');
  await mkdir(path.join(home, 'otra'));
  await writeFile(path.join(home, 'otra', 'SKILL.md'), 'Sin frontmatter.');

  const skills = loadSkills(home);
  assert.deepEqual(
    skills.map((s) => s.id),
    ['demo', 'otra']
  );
  assert.equal(loadSkills(path.join(home, 'nope')).length, 0);

  const workspace = await mkdtemp(path.join(tmpdir(), 'tamnora-skills-ws-'));
  await mkdir(path.join(workspace, 'demo'));
  await writeFile(path.join(workspace, 'demo', 'SKILL.md'), '---\nname: Demo WS\n---\nCuerpo workspace.');
  const merged = mergeSkills([loadSkills(home), loadSkills(workspace)]);
  assert.equal(merged.find((s) => s.id === 'demo').name, 'Demo WS');
});

test('parseSkillRef accepts skills.sh URLs, GitHub URLs and ids', () => {
  assert.deepEqual(parseSkillRef('https://skills.sh/vercel-labs/skills/find-skills'), {
    owner: 'vercel-labs',
    repo: 'skills',
    slug: 'find-skills',
  });
  assert.deepEqual(parseSkillRef('anthropics/skills/frontend-design'), {
    owner: 'anthropics',
    repo: 'skills',
    slug: 'frontend-design',
  });
  assert.deepEqual(parseSkillRef('https://github.com/vercel-labs/skills'), {
    owner: 'vercel-labs',
    repo: 'skills',
    slug: null,
  });
  assert.equal(parseSkillRef('solo-un-slug'), null);
});

test('resolveSkillDir encuentra la skill en las estructuras reales de los repos', () => {
  const tree = (paths) => paths.map((p) => ({ type: 'blob', path: p }));
  // Skill en la raiz.
  assert.equal(resolveSkillDir(tree(['SKILL.md', 'README.md']), { repo: 'ponytail' }), '');
  // Skill en una subcarpeta (cloudflare/security-audit-skill): es la unica.
  assert.equal(
    resolveSkillDir(tree(['skills/security-audit/SKILL.md', 'skills/security-audit/EXTRA.md']), {
      repo: 'security-audit-skill',
    }),
    'skills/security-audit'
  );
  // Slug pedido coincide con la carpeta, aunque este anidada.
  assert.equal(
    resolveSkillDir(tree(['skills/frontend-design/SKILL.md', 'skills/api-design/SKILL.md']), {
      slug: 'frontend-design',
      repo: 'skills',
    }),
    'skills/frontend-design'
  );
  // Varias skills y una carpeta se llama como el repo.
  assert.equal(
    resolveSkillDir(tree(['skills/ponytail/SKILL.md', 'skills/otra/SKILL.md']), { repo: 'ponytail' }),
    'skills/ponytail'
  );
  // Varias skills y ninguna coincide -> null (el caller lista las opciones).
  assert.equal(resolveSkillDir(tree(['a/SKILL.md', 'b/SKILL.md']), { repo: 'claude-skills' }), null);
});

test('fetchSkillFromGithub instala una skill que no esta en la raiz del repo', async () => {
  const realFetch = globalThis.fetch;
  const trees = {
    'cloudflare/security-audit-skill': [
      { type: 'blob', path: 'README.md' },
      { type: 'blob', path: 'skills/security-audit/SKILL.md' },
      { type: 'blob', path: 'skills/security-audit/EXTRA.md' },
    ],
    'alirezarezvani/claude-skills': [
      { type: 'blob', path: 'skills/uno/SKILL.md' },
      { type: 'blob', path: 'skills/dos/SKILL.md' },
    ],
  };
  globalThis.fetch = async (url) => {
    const u = String(url);
    const tree = /\/repos\/([^/]+\/[^/]+)\/git\/trees\//.exec(u);
    if (tree) return Response.json({ tree: trees[tree[1]] ?? [] });
    const meta = /\/repos\/([^/]+\/[^/]+)$/.exec(u);
    if (meta) return Response.json({ default_branch: 'main' });
    if (u.includes('raw.githubusercontent.com')) return new Response(u.endsWith('SKILL.md') ? '# skill' : 'extra');
    throw new Error(`url inesperada: ${u}`);
  };
  try {
    const skill = await fetchSkillFromGithub({ owner: 'cloudflare', repo: 'security-audit-skill', slug: null });
    assert.equal(skill.id, 'security-audit-skill');
    assert.deepEqual(skill.files.map((f) => f.path).sort(), ['EXTRA.md', 'SKILL.md']);

    // Repo con varias skills y sin slug: el error lista las opciones.
    await assert.rejects(
      () => fetchSkillFromGithub({ owner: 'alirezarezvani', repo: 'claude-skills', slug: null }),
      /El repo tiene 2: uno, dos.*claude-skills\/<slug>/
    );
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('buildSkillsPrompt lists enabled skills and is empty without skills', () => {
  assert.equal(buildSkillsPrompt([]), '');
  const text = buildSkillsPrompt([{ id: 'demo', name: 'Demo', description: 'desc', body: 'Hacé X.' }]);
  assert.match(text, /Demo/);
  assert.match(text, /Hacé X\./);
});

test('buildSkillsIndex lists id + when without the body (progressive disclosure)', () => {
  assert.equal(buildSkillsIndex([]), '');
  const text = buildSkillsIndex([{ id: 'demo', name: 'Demo', when: 'usar en PRs', body: 'SECRETO_BODY' }]);
  assert.match(text, /demo/);
  assert.match(text, /usar en PRs/);
  assert.match(text, /skill\(\{ name \}\)/);
  assert.doesNotMatch(text, /SECRETO_BODY/);
});

test('el catálogo de skills trae cuerpo con frontmatter parseable', () => {
  assert.ok(SKILLS_CATALOG.length > 0);
  for (const entry of SKILLS_CATALOG) {
    assert.match(entry.id, /^[a-z0-9][a-z0-9_-]*$/);
    assert.ok(entry.body.trim().length > 0);
  }
  assert.equal(skillCatalogEntry('code-review').id, 'code-review');
  assert.equal(skillCatalogEntry('nope'), null);
});
