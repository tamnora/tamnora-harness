// Elegir proyecto: un chat de Telegram arranca eligiendo en qué carpeta de la
// raíz trabajar, y cada proyecto tiene su propia sesión del harness.

import path from 'node:path';
import { resolveExistingDir, listSubdirs } from '../../workspace.js';
import { send } from './api.js';

export const MAX_PROJECTS = 24;

/** Carpeta raíz para elegir proyecto: la predeterminada de la consola o el cwd. */
export function projectRoot(T) {
  const stored = T.ctx.store.getSetting('defaultCwd');
  const candidate = stored || T.root || T.ctx.cwd;
  try {
    return resolveExistingDir(candidate);
  } catch {
    return T.ctx.cwd;
  }
}

export function listProjects(T) {
  try {
    return listSubdirs(projectRoot(T)).map((dir) => ({ name: dir.name, path: dir.path }));
  } catch {
    return [];
  }
}

export function projectLabel(session) {
  const cwd = session?.cwd || '';
  return cwd ? path.basename(cwd) : 'sin carpeta';
}

/** Un proyecto está habilitado si alguna pestaña abierta de la consola lo usa. */
export function projectIsOpen(T, session) {
  const ids = T.ctx.presence?.ids?.() ?? [];
  if (!ids.length) return false;
  const cwd = session?.cwd || '';
  return ids.some((id) => {
    const open = T.ctx.store.getSession(id);
    return open && (open.cwd || '') === cwd;
  });
}

export function activeSessionId(T, chatId) {
  const key = T.sessionKey(chatId);
  const id = T.ctx.store.getSetting(key);
  if (!id) return null;
  if (T.ctx.store.getSession(id)) return id;
  // El vinculo apunta a una sesion que ya no existe (se borro desde la consola).
  // Antes se quedaba guardado para siempre y el sintoma era que el bot volvia a
  // preguntar el proyecto sin decir por que.
  forgetLink(T, chatId, id);
  return null;
}

/** Borra el vinculo del chat y el inverso de la sesion. */
export function forgetLink(T, chatId, sessionId = null) {
  const store = T.ctx.store;
  const previo = sessionId ?? store.getSetting(T.sessionKey(chatId));
  store.deleteSetting(T.sessionKey(chatId));
  if (previo) store.deleteSetting(T.reverseKey(previo));
}

/**
 * Limpia los vinculos que apuntan a sesiones que ya no existen. Se corre al
 * arrancar el canal: los `telegram:session:<id>` se acumulaban con cada sesion
 * cerrada (habia 11 apuntando al mismo chat) y ensuciaban a que sesion responde
 * el chat.
 */
export function pruneLinks(T) {
  const store = T.ctx.store;
  const all = store.allSettings?.() ?? {};
  for (const [key, value] of Object.entries(all)) {
    if (key.startsWith('telegram:session:')) {
      if (!store.getSession(key.slice('telegram:session:'.length))) store.deleteSetting(key);
    } else if (key.startsWith('telegram:chat:')) {
      if (!value || !store.getSession(String(value))) store.deleteSetting(key);
    }
  }
}

export function createSessionForProject(T, chatId, cwd) {
  const sessionId = T.ctx.store.createSession({
    title: path.basename(cwd) || `Telegram ${chatId}`,
    provider: T.ctx.effectiveProviderId(),
    model: T.ctx.effectiveModel(),
    cwd,
    meta: { telegramChatId: String(chatId) },
  });
  T.ctx.store.setSetting(T.sessionKey(chatId), sessionId);
  T.ctx.store.setSetting(T.reverseKey(sessionId), String(chatId));
  return sessionId;
}

export function resolveProjectArg(T, arg) {
  const value = String(arg ?? '').trim();
  if (!value) return null;
  if (/[\\/]/.test(value) || /^[a-zA-Z]:/.test(value)) return value;
  const projects = listProjects(T);
  const exact = projects.find((p) => p.name.toLowerCase() === value.toLowerCase());
  if (exact) return exact.path;
  const matches = projects.filter((p) => p.name.toLowerCase().includes(value.toLowerCase()));
  return matches.length === 1 ? matches[0].path : null;
}

export async function sendProjectPicker(T, chatId, { text } = {}) {
  const base = projectRoot(T);
  const all = listProjects(T);
  const shown = all.slice(0, MAX_PROJECTS);
  T.projectChoices.set(String(chatId), shown);
  const rows = shown.map((project, index) => [{ text: project.name, callback_data: `proj:${index}` }]);
  rows.push([{ text: `?? usar «${path.basename(base)}»`, callback_data: 'proj:root' }]);
  const intro = text || '¿En qué proyecto vas a trabajar?';
  await send(T, chatId, `${intro}\n\nraíz: ${base}`, { reply_markup: { inline_keyboard: rows } });
  if (all.length > shown.length) {
    await send(T, chatId, `Hay ${all.length} proyectos; mostré ${shown.length}. Para otro, usá /proyecto <nombre>.`);
  }
}

export async function selectProject(T, chatId, projectPath) {
  let cwd;
  try {
    cwd = resolveExistingDir(projectPath);
  } catch (error) {
    return send(T, chatId, `No pude usar ese proyecto: ${error.message}`);
  }
  createSessionForProject(T, chatId, cwd);
  const key = String(chatId);
  const pending = T.pendingInputs.get(key);
  T.pendingInputs.delete(key);
  await send(T, chatId, `Proyecto «${path.basename(cwd)}».${pending ? '' : ' Mandá tu mensaje.'}`);
  if (pending) T.run(T, chatId, pending.input, pending.images).catch((error) => T.log(`telegram: ${error?.message ?? error}`));
}
