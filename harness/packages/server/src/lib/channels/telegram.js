// Canal de Telegram: long polling (no necesita URL publica) con soporte de
// texto, imagenes, notas de voz (transcripcion) y aprobaciones por botones
// inline. Cada chat mapea a una sesion del harness, que ahora empieza eligiendo
// proyecto (una carpeta de la raiz configurada en la consola).
//
// La logica vive en los modulos de `telegram/`: este ensambla el estado del
// canal (`T`), corre el polling y maneja los avisos de otros canales.

import { send, tg } from './telegram/api.js';
import { permissionMessage, permissionKeyboard } from './telegram/permissions.js';
import { pruneLinks } from './telegram/projects.js';
import { projectIsOpen, projectLabel } from './telegram/projects.js';
import { enviarCaptura, enviarNotaDeVoz } from './telegram/media.js';
import { handleCallback, handleMessage } from './telegram/commands.js';
import { run } from './telegram/run.js';
import { projectTag, toTelegramHtml } from './telegram/text.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Quita el formato HTML (fallback cuando Telegram rechaza el `parse_mode`). */
function sinFormato(html) {
  return String(html ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export { describePermission, completionFooter } from './telegram/text.js';
export { getTelegramBotInfo } from './telegram/api.js';

// Eventos que se entregan al chat y por lo tanto mueven el vinculo de sesion a
// esa sesion (los parciales de texto NO: hacian saltar el chat entre sesiones).
const VINCULA = new Set(['done', 'error', 'agent_end', 'permission']);

/**
 * Arranca el canal de Telegram. Devuelve `{ stop, notify }` o `null` sin token.
 */
export function startTelegramChannel(
  ctx,
  {
    token,
    allowedChatIds = [],
    transcribeModel = 'whisper-1',
    transcribeProvider = '',
    notify = {},
    root = '',
    log = () => {},
  } = {}
) {
  if (!token) return null;
  const allowed = new Set(allowedChatIds.map(String));
  const notifyConfig = {
    enabled: notify?.enabled === true,
    done: notify?.done !== false,
    error: notify?.error !== false,
    permission: notify?.permission !== false,
    agent: notify?.agent !== false,
  };

  // Estado compartido entre los modulos de `telegram/`. Cada funcion recibe `T`
  // como primer parametro y lee/escribe este estado.
  const T = {
    ctx,
    token,
    root,
    log,
    transcribeModel,
    transcribeProvider,
    controllers: new Map(),
    ownSessions: new Set(),
    modelChoices: new Map(),
    projectChoices: new Map(),
    pendingInputs: new Map(),
    askSessions: new Map(), // askId -> sessionId, para "Permitir todo"
    authorized: (chatId) => allowed.size > 0 && allowed.has(String(chatId)),
    sessionKey: (chatId) => `telegram:chat:${chatId}`,
    reverseKey: (sessionId) => `telegram:session:${sessionId}`,
    run,
  };
  let running = true;
  let offset = 0;

  async function loop() {
    while (running) {
      let updates = [];
      try {
        updates = await tg(T.token, 'getUpdates', {
          offset,
          timeout: 25,
          allowed_updates: ['message', 'callback_query'],
        });
      } catch (error) {
        if (error.status === 401 || error.status === 404) {
          log(`telegram: token invalido (${error.message}); se detiene el bot.`);
          running = false;
          return;
        }
        await sleep(3000);
        continue;
      }
      for (const update of updates) {
        offset = update.update_id + 1;
        if (update.message) handleMessage(T, update.message).catch((error) => log(`telegram: ${error?.message ?? error}`));
        else if (update.callback_query) handleCallback(T, update.callback_query).catch((error) => log(`telegram: ${error?.message ?? error}`));
      }
    }
  }

  // Al arrancar se limpian los vinculos a sesiones borradas: se acumulaban con
  // cada sesion cerrada y dejaban al chat apuntando a una conversacion que ya no
  // existe (el bot volvia a preguntar el proyecto sin explicar por que).
  pruneLinks(T);

  loop().catch((error) => log(`telegram: ${error?.message ?? error}`));

  /**
   * Un aviso de una sesion deja ese chat apuntando a ESA sesion: responder al
   * mensaje continua la conversacion que lo origino. Antes el aviso llegaba
   * pero el chat seguia en su sesion propia, asi que la respuesta entraba a otra
   * conversacion ("no toma los datos de la sesion del mensaje").
   * Devuelve true si el vinculo cambio (para avisarlo una sola vez).
   */
  function link(chatId, sessionId) {
    const key = T.sessionKey(chatId);
    const previo = ctx.store.getSetting(key);
    if (previo !== sessionId) {
      // Al mover el chat a otra sesion, el inverso de la anterior se borra: si no,
      // se acumulaba un `telegram:session:*` por cada sesion que alguna vez aviso.
      if (previo) ctx.store.deleteSetting(T.reverseKey(previo));
      ctx.store.setSetting(key, sessionId);
    }
    ctx.store.setSetting(T.reverseKey(sessionId), String(chatId));
    return previo !== sessionId;
  }


  /** Chats que deben recibir un aviso de una sesion (vinculo explicito o proyecto abierto). */
  function notifyTargets(sessionId) {
    const explicit = ctx.store.getSetting(T.reverseKey(sessionId));
    if (explicit) return [String(explicit)];
    if (!notifyConfig.enabled) return [];
    const session = ctx.store.getSession(sessionId);
    if (!session || !projectIsOpen(T, session)) return [];
    return [...allowed];
  }

  return {
    id: 'telegram',
    stop() {
      running = false;
      for (const controller of T.controllers.values()) controller.abort();
      T.controllers.clear();
    },
    /** Avisa sobre un run de otra interfaz (la consola), siempre con el proyecto. */
    notify(sessionId, event) {
      if (T.ownSessions.has(sessionId)) return;

      // Las tools `speak` y `screenshot` entregan en vivo a un chat vinculado.
      if (event.type === 'tool_call') {
        if (event.data?.name !== 'speak') return;
        const linked = ctx.store.getSetting(T.reverseKey(sessionId));
        if (linked) {
          enviarNotaDeVoz(T, linked, event.data?.args?.texto, {
            voice: event.data?.args?.voice,
            rate: event.data?.args?.rate,
            pitch: event.data?.args?.pitch,
          });
        }
        return;
      }
      if (event.type === 'tool_result' && event.data?.name === 'screenshot') {
        const linked = ctx.store.getSetting(T.reverseKey(sessionId));
        const shot = event.data?.meta?.screenshot;
        if (linked && shot?.name) enviarCaptura(T, linked, shot.name, shot.url);
        return;
      }

      const targets = notifyTargets(sessionId);
      if (!targets.length) return;
      const session = ctx.store.getSession(sessionId);
      const project = projectLabel(session);
      // Solo los eventos que se entregan y invitan a responder mueven el vinculo.
      // Antes se vinculaba en CADA evento, incluidos los parciales de texto: con
      // dos sesiones vivas el chat saltaba de una a otra segun cual emitiera
      // ultimo, y responder terminaba en la conversacion equivocada.
      const avisa = VINCULA.has(event.type);
      const vinculado = avisa ? targets.map((chatId) => link(chatId, sessionId)).some(Boolean) : false;
      const seguirHtml = vinculado ? '\n\n<i>Respondé acá para seguir esta sesión.</i>' : '';
      const seguirTexto = vinculado ? '\n\nRespondé acá para seguir esta sesión.' : '';

      if (event.type === 'done' && notifyConfig.done) {
        const cuerpo = String(event.data?.content ?? '').slice(0, 3500);
        const text = `${projectTag(project)} ✓ Sesión terminada.${seguirHtml}\n\n${toTelegramHtml(cuerpo)}\n\n${projectTag(project)}`;
        // Con `parse_mode` el markdown del modelo se ve formateado en vez de
        // `**crudo**`; si Telegram rechaza el HTML se reenvia sin formato para no
        // perder el aviso.
        for (const chatId of targets) {
          send(T, chatId, text, { parse_mode: 'HTML' })
            .catch(() => send(T, chatId, sinFormato(text)).catch(() => {}));
        }
      } else if (event.type === 'error' && notifyConfig.error) {
        const text = `${projectTag(project)} ❌ Error en la sesión: ${event.data?.message ?? ''}${seguirTexto}\n\n${projectTag(project)}`;
        for (const chatId of targets) send(T, chatId, text).catch(() => {});
      } else if (event.type === 'agent_end' && notifyConfig.agent) {
        const text = `${projectTag(project)} 🤖 Subagente ${event.data?.status}: ${String(event.data?.content ?? '').slice(0, 1500)}${seguirTexto}\n\n${projectTag(project)}`;
        for (const chatId of targets) send(T, chatId, text).catch(() => {});
      } else if (event.type === 'permission' && notifyConfig.permission) {
        const askId = event.data?.askId;
        if (!askId) return;
        if (event.data?.sessionId) T.askSessions.set(askId, event.data.sessionId);
        const text = permissionMessage(project, event.data?.name ?? 'una tool', event.data?.args);
        for (const chatId of targets) {
          send(T, chatId, text, { reply_markup: permissionKeyboard(askId) }).catch(() => {});
        }
      }
    },
  };
}
