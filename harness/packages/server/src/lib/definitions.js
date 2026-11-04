// Registro comun de definiciones en markdown (skills y subagentes): raices
// casa + workspace, merge con prioridad al workspace y estado on/off en un
// setting (`disabledSkills` / `disabledAgents`).

import path from 'node:path';
import { rm } from 'node:fs/promises';
import { homeDir } from './core.js';

export const DEFINITION_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

/** Raices, de menor a mayor prioridad: casa y despues workspace. */
export function definitionRoots(cwd, kind) {
  return [path.join(homeDir(), kind), path.join(cwd, '.tamnora', kind)];
}

/** Carga y mergea las definiciones, marcando `root` y si viven en la casa. */
export function allDefinitions(cwd, { kind, load, merge }) {
  const home = path.join(homeDir(), kind);
  return merge(definitionRoots(cwd, kind).map((root) => load(root).map((item) => ({ ...item, root, home: root === home }))));
}

function disabledKey(kind) {
  return `disabled${kind[0].toUpperCase()}${kind.slice(1)}`;
}

export function disabledDefinitionIds(store, kind) {
  const raw = store.getSetting(disabledKey(kind));
  return new Set(Array.isArray(raw) ? raw.map(String) : []);
}

export function setDefinitionEnabled(store, kind, id, enabled) {
  const current = disabledDefinitionIds(store, kind);
  if (enabled) current.delete(id);
  else current.add(id);
  store.setSetting(disabledKey(kind), [...current]);
}

export function removeDefinition(kind, id) {
  return rm(path.join(homeDir(), kind, String(id)), { recursive: true, force: true });
}
