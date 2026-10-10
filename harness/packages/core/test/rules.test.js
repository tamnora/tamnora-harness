import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  parseRuleMarkdown,
  loadRules,
  staticRules,
  pathRules,
  ruleMatchesPath,
  rulesForPath,
  buildStaticRulesBlock,
  buildPathRulesBlock,
} from '../src/rules/index.js';

test('parseRuleMarkdown reads paths and body', () => {
  const rule = parseRuleMarkdown('---\nname: Estilo\npaths: ["src/**/*.js", "lib/*.ts"]\n---\nUsá comillas simples.', 'x');
  assert.equal(rule.name, 'Estilo');
  assert.deepEqual(rule.paths, ['src/**/*.js', 'lib/*.ts']);
  assert.match(rule.body, /comillas simples/);

  const plain = parseRuleMarkdown('Sin frontmatter.', 'y');
  assert.deepEqual(plain.paths, []);
  assert.equal(plain.body, 'Sin frontmatter.');
});

test('ruleMatchesPath uses glob semantics', () => {
  const rule = { paths: ['src/**/*.js', 'docs/*.md'] };
  assert.equal(ruleMatchesPath(rule, 'src/a/b.js'), true);
  assert.equal(ruleMatchesPath(rule, 'src/a/b.ts'), false);
  assert.equal(ruleMatchesPath(rule, 'docs/guia.md'), true);
  assert.equal(ruleMatchesPath(rule, 'docs/sub/guia.md'), false);
});

test('loadRules scans glob patterns and splits static/path rules', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-rules-'));
  await mkdir(path.join(cwd, '.tamnora', 'rules'), { recursive: true });
  await writeFile(
    path.join(cwd, '.tamnora', 'rules', 'estilo.md'),
    '---\npaths: src/**\n---\n# Estilo\nUsá punto y coma.'
  );
  await writeFile(path.join(cwd, '.tamnora', 'rules', 'general.md'), '# General\nSé conciso.');

  const rules = await loadRules(cwd, ['.tamnora/rules/*.md']);
  assert.equal(rules.length, 2);
  assert.equal(staticRules(rules).length, 1);
  assert.equal(pathRules(rules).length, 1);

  const matched = rulesForPath(rules, 'src/index.js');
  assert.equal(matched.length, 1);
  assert.match(matched[0].body, /punto y coma/);
});

test('buildStaticRulesBlock and buildPathRulesBlock render bodies', () => {
  const rules = [
    { id: 'a', paths: [], body: 'Sé conciso.' },
    { id: 'b', paths: ['src/**'], body: 'Usá 2 espacios.' },
  ];
  assert.equal(buildStaticRulesBlock([]), '');
  assert.match(buildStaticRulesBlock(rules), /Sé conciso\./);
  assert.doesNotMatch(buildStaticRulesBlock(rules), /2 espacios/);
  assert.match(buildPathRulesBlock([rules[1]], 'src/x.js'), /2 espacios/);
});
