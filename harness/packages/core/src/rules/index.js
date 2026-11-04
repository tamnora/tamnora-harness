// Reglas de proyecto por path: archivos `.md` con frontmatter `paths:` (globs).
// Las que no tienen `paths` son estáticas (van siempre al system prompt); las
// que sí, se inyectan en runtime cuando una tool toca un archivo que matchea.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { globToRegExp, globFiles } from '../tools/glob.js';
import { parseFrontmatter, parseListValue } from '../frontmatter.js';

/** Parsea un archivo de reglas: frontmatter (name, paths/globs) + body. */
export function parseRuleMarkdown(text, fallbackId = '') {
  const { fields, body } = parseFrontmatter(text);
  const listed = fields.paths ?? fields.globs ?? fields.path;
  return {
    name: fields.name || fallbackId,
    paths: normalizePaths(listed === undefined ? [] : parseListValue(listed)),
    body,
  };
}

function normalizePaths(paths) {
  return [...new Set((paths ?? []).map((p) => String(p).replace(/\\/g, '/').replace(/^\.?\//, '').trim()).filter(Boolean))];
}

/** Carga y parsea los archivos de reglas que matchean `patterns` (rel a `root`). */
export async function loadRules(root, patterns = []) {
  const rules = [];
  for (const rel of await globFiles(root, patterns)) {
    try {
      const text = await readFile(path.join(root, rel), 'utf8');
      const parsed = parseRuleMarkdown(text, rel);
      if (!parsed.body) continue;
      rules.push({ id: rel, name: parsed.name, paths: parsed.paths, body: parsed.body });
    } catch {
      /* ignore unreadable rule */
    }
  }
  return rules.sort((a, b) => a.id.localeCompare(b.id, 'es'));
}

/** Reglas sin `paths` (aplican siempre). */
export function staticRules(rules = []) {
  return rules.filter((r) => !r.paths?.length);
}

/** Reglas con `paths` (contextuales). */
export function pathRules(rules = []) {
  return rules.filter((r) => r.paths?.length);
}

/** ¿La regla aplica a `relPath`? */
export function ruleMatchesPath(rule, relPath) {
  const rel = String(relPath ?? '').replace(/\\/g, '/').replace(/^\.?\//, '');
  if (!rel) return false;
  return (rule.paths ?? []).some((pattern) => globToRegExp(pattern).test(rel));
}

/** Reglas contextuales que aplican a `relPath`. */
export function rulesForPath(rules, relPath) {
  return pathRules(rules).filter((r) => ruleMatchesPath(r, relPath));
}

/** Bloque de system prompt con reglas estáticas. */
export function buildStaticRulesBlock(rules) {
  const list = staticRules(rules);
  if (!list.length) return '';
  const parts = ['## Reglas del proyecto'];
  for (const rule of list) parts.push('', rule.body);
  return parts.join('\n');
}

/** Bloque inyectable con las reglas que aplican a un archivo. */
export function buildPathRulesBlock(rules, relPath) {
  if (!rules.length) return '';
  const parts = [`## Reglas del proyecto para ${relPath}`];
  for (const rule of rules) parts.push('', rule.body);
  return parts.join('\n');
}
