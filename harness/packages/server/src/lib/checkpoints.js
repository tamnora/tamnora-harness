// Checkpoints: pre-imagen de los archivos que `write`/`edit` van a tocar, para
// poder "deshacer" un turno. Se guardan en la casa (`checkpoints/`), no en el
// workspace, asi no ensucian el repo. Indexados por `sessionId` + turno (id del
// mensaje del usuario que abrio el run).

import path from 'node:path';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { homeDir, resolveInRoot } from './core.js';

const MAX_FILE_BYTES = 512 * 1024;

function checkpointsDir() {
  return path.join(homeDir(), 'checkpoints');
}

function manifestPath(sessionId) {
  const safe = String(sessionId).replace(/[^a-zA-Z0-9_-]/g, '-');
  return path.join(checkpointsDir(), `${safe}.json`);
}

async function readManifest(sessionId) {
  try {
    return JSON.parse(await readFile(manifestPath(sessionId), 'utf8'));
  } catch {
    return {};
  }
}

async function writeManifest(sessionId, manifest) {
  await mkdir(checkpointsDir(), { recursive: true });
  await writeFile(manifestPath(sessionId), JSON.stringify(manifest), 'utf8');
}

/**
 * Handler de `onLifecycle` que, antes de un `write`/`edit`, guarda la version
 * previa del archivo (o marca que no existia) para el turno `turnId`.
 *
 * `attempt` marca a que intento del objetivo pertenece la escritura, **dentro** de
 * la entrada: la clave del manifiesto sigue siendo el id del mensaje para que
 * `rewind` siga restaurando el turno entero y truncando el historial.
 */
export function createCheckpointer(ctx, { sessionId, cwd, turnId, attempt = 0 }) {
  if (!sessionId || !turnId) return null;
  return async function onLifecycle(event) {
    if (event?.type !== 'tool.before') return undefined;
    if (event.name !== 'write' && event.name !== 'edit') return undefined;
    const rel = String(event.args?.path ?? '').trim();
    if (!rel) return undefined;
    let abs;
    try {
      abs = resolveInRoot(cwd, rel);
    } catch {
      return undefined;
    }
    let entry;
    try {
      const st = await stat(abs);
      if (!st.isFile() || st.size > MAX_FILE_BYTES) return undefined;
      entry = { path: rel, existed: true, content: (await readFile(abs)).toString('base64') };
    } catch {
      entry = { path: rel, existed: false, content: null };
    }
    if (attempt) entry.attempt = attempt;
    const manifest = await readManifest(sessionId);
    const list = manifest[turnId] ?? (manifest[turnId] = []);
    if (!list.some((item) => item.path === rel)) list.push(entry);
    await writeManifest(sessionId, manifest);
    return undefined;
  };
}

/** Turnos (ids de mensaje) que tienen checkpoint guardado. */
export async function checkpointTurns(sessionId) {
  return Object.keys(await readManifest(sessionId));
}

/** Restaura los archivos del turno y trunca el historial desde ese mensaje. */
export async function rewindSession(ctx, sessionId, turnId) {
  const session = ctx.store.getSession(sessionId);
  const cwd = session?.cwd || ctx.cwd;
  const manifest = await readManifest(sessionId);
  const entries = manifest[turnId] ?? [];
  let restored = 0;
  const files = [];
  for (const entry of entries) {
    let abs;
    try {
      abs = resolveInRoot(cwd, entry.path);
    } catch {
      continue;
    }
    try {
      if (entry.existed) {
        await mkdir(path.dirname(abs), { recursive: true });
        await writeFile(abs, Buffer.from(entry.content ?? '', 'base64'));
      } else {
        await rm(abs, { force: true });
      }
      restored += 1;
      files.push(entry.path);
    } catch {
      // un archivo que no se pudo restaurar no frena el resto
    }
  }
  const removed = ctx.store.deleteMessagesFrom(sessionId, turnId);
  if (manifest[turnId]) {
    delete manifest[turnId];
    await writeManifest(sessionId, manifest);
  }
  return { restored, removed, files, turnId };
}
