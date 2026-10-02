import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseSkillMarkdown, loadSkills, mergeSkills, buildSkillsPrompt } from '../src/skills/index.js';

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

test('buildSkillsPrompt lists enabled skills and is empty without skills', () => {
  assert.equal(buildSkillsPrompt([]), '');
  const text = buildSkillsPrompt([{ id: 'demo', name: 'Demo', description: 'desc', body: 'Hacé X.' }]);
  assert.match(text, /Demo/);
  assert.match(text, /Hacé X\./);
});
