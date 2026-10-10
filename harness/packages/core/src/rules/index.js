// Reglas de proyecto por path: archivos `.md` con frontmatter `paths:` (globs).
// Las que no tienen `paths` son estáticas (van siempre al system prompt); las
// que sí, se inyectan en runtime cuando una tool toca un archivo que matchea.

import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { globToRegExp } from '../tools/glob.js';

/** Parsea un archivo de reglas: frontmatter (name, paths/globs) + body. */
export function parseRuleMarkdown(text, fallbackId = '') {
  const source = String(text ?? '');
  let name = fallbackId;
  let paths = [];
  let body = source.trim();
  const match = source.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$/);
  if (match) {
    body = match[2].trim();
    for (const line of match[1].split(/\r?\n/)) {
      const kv = line.match(/^([A-Za-z][\w-]*)\s*:\s*(.*)$/);
      if (!kv) continue;
      const key = kv[1].toLowerCase();
      const value = kv[2].trim();
      if (key === 'name') name = value.replace(/^["']|["']$/g, '');
      else if (key === 'paths' || key === 'globs' || key === 'path') paths = parseList(value);
    }
  }
  return { name: name || fallbackId, paths: normalizePaths(paths), body };
}

function parseList(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return [];
  const inner = raw.startsWith('[') && raw.endsWith(']') ? raw.slice(1, -1) : raw;
  return inner
    .split(',')
    .map((s) => s.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean);
}

function normalizePaths(paths) {
  return [...new Set((paths ?? []).map((p) => String(p).replace(/\\/g, '/').replace(/^\.?\//, '').trim()).filter(Boolean))];
}

function hasGlob(pattern) {
  return /[*?]/.test(pattern);
}

function fixedPrefix(pattern) {
  if (!hasGlob(pattern)) return pattern;
  const at = pattern.search(/[*?]/);
  const slash = pattern.slice(0, at).lastIndexOf('/');
  return slash >= 0 ? pattern.slice(0, slash) : '';
}

/** Carga y parsea los archivos de reglas que matchean `patterns` (rel a `root`). */
export async function loadRules(root, patterns = []) {
  const seen = new Set();
  const rules = [];
  for (const pattern of patterns) {
    const normalized = String(pattern).replace(/\\/g, '/');
    const candidates = await matchFiles(root, normalized);
    for (const rel of candidates) {
      if (seen.has(rel)) continue;
      seen.add(rel);
      try {
        const text = await readFile(path.join(root, rel), 'utf8');
        const parsed = parseRuleMarkdown(text, rel);
        if (!parsed.body) continue;
        rules.push({ id: rel, name: parsed.name, paths: parsed.paths, body: parsed.body });
      } catch {
        /* ignore unreadable rule */
      }
    }
  }
  return rules.sort((a, b) => a.id.localeCompare(b.id, 'es'));
}

async function matchFiles(root, pattern) {
  if (!hasGlob(pattern)) {
    try {
      return (await stat(path.join(root, pattern))).isFile() ? [pattern] : [];
    } catch {
      return [];
    }
  }
  const prefix = fixedPrefix(pattern);
  const base = prefix ? path.join(root, prefix) : root;
  const files = [];
  const walk = async (dir, depth) => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < 6 && entry.name !== '.git' && entry.name !== 'node_modules') {
          await walk(full, depth + 1);
        }
      } else if (entry.isFile()) {
        const rel = path.relative(root, full).replace(/\\/g, '/');
        files.push(rel);
      }
    }
  };
  await walk(base, 0);
  const re = globToRegExp(pattern);
  return files.filter((rel) => re.test(rel));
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
