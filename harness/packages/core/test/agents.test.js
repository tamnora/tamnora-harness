import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  AGENT_FILE,
  parseAgentMarkdown,
  loadAgents,
  mergeAgents,
  buildAgentsIndex,
  buildSubagentPrompt,
  writeAgentFile,
} from '../src/agents/index.js';

test('parseAgentMarkdown reads frontmatter, lists and the body', () => {
  const parsed = parseAgentMarkdown(
    '---\nname: Revisor\ndescription: Busca bugs\nmodel: claude\nprovider: anthropic\nmode: plan\neffort: high\nmaxRounds: 4\nbackground: true\ntools: read, grep\nskills: [code-review, tests]\n---\n\n# Rol\nMirá el diff.',
    'revisor'
  );
  assert.equal(parsed.id, 'revisor');
  assert.equal(parsed.name, 'Revisor');
  assert.equal(parsed.description, 'Busca bugs');
  assert.equal(parsed.model, 'claude');
  assert.equal(parsed.provider, 'anthropic');
  assert.equal(parsed.mode, 'plan');
  assert.equal(parsed.effort, 'high');
  assert.equal(parsed.maxRounds, 4);
  assert.equal(parsed.background, true);
  assert.deepEqual(parsed.tools, ['read', 'grep']);
  assert.deepEqual(parsed.skills, ['code-review', 'tests']);
  assert.match(parsed.body, /Mirá el diff/);

  const plain = parseAgentMarkdown('Solo cuerpo.', 'x');
  assert.equal(plain.name, 'x');
  assert.equal(plain.background, false, 'sin declarar, el subagente es sincrono');
  assert.equal(plain.tools, null);
  assert.equal(plain.skills, null);
  assert.equal(plain.body, 'Solo cuerpo.');
});

test('loadAgents scans directories and standalone .md files', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tamnora-agents-'));
  await mkdir(path.join(root, 'revisor'));
  await writeFile(path.join(root, 'revisor', AGENT_FILE), '---\nname: Revisor\n---\nCuerpo.');
  await writeFile(path.join(root, 'tests.md'), '---\nname: Tests\n---\nCuerpo tests.');
  await writeFile(path.join(root, 'ignorado.txt'), 'no es un agente');

  const agents = loadAgents(root);
  assert.deepEqual(
    agents.map((agent) => agent.id),
    ['revisor', 'tests']
  );
  assert.equal(agents.find((agent) => agent.id === 'revisor').name, 'Revisor');
  assert.equal(loadAgents(path.join(root, 'nope')).length, 0);
});

test('mergeAgents lets the workspace override the casa agent', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'tamnora-agents-home-'));
  const workspace = await mkdtemp(path.join(tmpdir(), 'tamnora-agents-ws-'));
  await mkdir(path.join(home, 'demo'));
  await writeFile(path.join(home, 'demo', AGENT_FILE), '---\nname: Demo casa\n---\nCasa.');
  await mkdir(path.join(workspace, 'demo'));
  await writeFile(path.join(workspace, 'demo', AGENT_FILE), '---\nname: Demo workspace\n---\nWorkspace.');

  const merged = mergeAgents([loadAgents(home), loadAgents(workspace)]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].name, 'Demo workspace');
});

test('buildAgentsIndex catalogs subagents and buildSubagentPrompt includes instructions', () => {
  assert.equal(buildAgentsIndex([]), '');
  const index = buildAgentsIndex([
    { id: 'revisor', name: 'Revisor', description: 'Busca bugs' },
    { id: 'docs', name: 'Docs' },
  ]);
  assert.match(index, /task\(\{ agent: "<id>"/);
  assert.match(index, /revisor: Revisor — Busca bugs/);
  assert.match(index, /docs: Docs/);

  const prompt = buildSubagentPrompt({ id: 'revisor', name: 'Revisor', description: 'Busca bugs', body: 'Mirá el diff.' }, { basePrompt: 'BASE' });
  assert.match(prompt, /BASE/);
  assert.match(prompt, /subagente "Revisor"/);
  assert.match(prompt, /Mirá el diff\./);
});

test('writeAgentFile round-trips through parseAgentMarkdown', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tamnora-agents-write-'));
  await writeAgentFile(path.join(root, 'revisor'), {
    id: 'revisor',
    name: 'Revisor',
    description: 'Busca bugs',
    model: 'gpt',
    provider: 'openai',
    mode: 'plan',
    effort: 'low',
    maxRounds: 3,
    background: true,
    tools: ['read'],
    skills: null,
    body: '# Rol\nMirá el diff.',
  });
  const text = await readFile(path.join(root, 'revisor', AGENT_FILE), 'utf8');
  const parsed = parseAgentMarkdown(text, 'revisor');
  assert.equal(parsed.name, 'Revisor');
  assert.equal(parsed.effort, 'low');
  assert.equal(parsed.maxRounds, 3);
  assert.equal(parsed.background, true, 'el background declarado sobrevive al round-trip');
  assert.deepEqual(parsed.tools, ['read']);
  assert.equal(parsed.skills, null);
  assert.match(parsed.body, /Mirá el diff/);

  await assert.rejects(() => writeAgentFile(path.join(root, '..'), { id: '../escape', body: 'x' }), /inválido/);
});
