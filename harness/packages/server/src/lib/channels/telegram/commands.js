// Mensajes entrantes de Telegram: comandos (`/proyecto`, `/model`, ...), notas
// de voz, fotos y los botones de los paneles.

import { resolveMode, listProviderModels, PROVIDER_META } from '../../core.js';
import { downloadFile, send, tg } from './api.js';
import { enviarNotaDeVoz } from './media.js';
import {
  activeSessionId,
  projectLabel,
  projectRoot,
  resolveProjectArg,
  selectProject,
  sendProjectPicker,
} from './projects.js';
import { resumirSesion, run } from './run.js';
import { transcribeAudio } from '../../transcribe.js';

const HELP = [
  'Tamnora Harness — bot',
  '',
  '/proyecto [nombre] — elegí el proyecto (sin argumento: lista)',
  '/new — nueva sesión (vuelve a preguntar el proyecto)',
  '/resumen — resumen en texto de la conversación',
  '/audioresumen — el resumen como nota de voz',
  '/menu — panel con botones (modelo, modo, proveedor)',
  '/status — proveedor, modelo, modo, proyecto y sesión',
  '/model [id] — cambia el modelo (sin id: lista con botones)',
  '/provider [id] — cambia el proveedor (sin id: lista)',
  '/mode [plan|build] — cambia el modo (sin arg: panel)',
  '/estricto [on|off] — el agente hace solo lo pedido (sin arg: alterna)',
  '/stop — cancela la respuesta en curso',
  '/help — esta ayuda',
  '',
  'Podés mandar texto, imágenes o notas de voz.',
].join('\n');

function transcribe(T, buffer, filename) {
  return transcribeAudio(T.ctx, {
    buffer,
    filename,
    providerId: T.transcribeProvider || undefined,
    model: T.transcribeModel,
  });
}

export async function sendMenu(T, chatId) {
  const sessionId = activeSessionId(T, chatId);
  const session = sessionId ? T.ctx.store.getSession(sessionId) : null;
  const providerId = session?.provider || T.ctx.effectiveProviderId();
  const model = session?.model || T.ctx.effectiveModel() || '-';
  const mode = resolveMode(T.ctx.effectiveMode());
  const text = [
    '⚙ Panel',
    `proyecto: ${session ? projectLabel(session) : '(elegí con /proyecto)'}`,
    `proveedor: ${providerId}`,
    `modelo: ${model}`,
    `modo: ${mode.label}`,
  ].join('\n');
  await send(T, chatId, text, {
    reply_markup: {
      inline_keyboard: [
        [
          { text: mode.id === 'plan' ? '⚙ Plan' : 'Plan', callback_data: 'mode:plan' },
          { text: mode.id === 'agent' ? '⚙ Build' : 'Build', callback_data: 'mode:agent' },
        ],
        [
          { text: 'modelos', callback_data: 'menu:models' },
          { text: 'proveedores', callback_data: 'menu:providers' },
        ],
        [
          { text: '?? proyecto', callback_data: 'menu:project' },
          { text: '?? nueva', callback_data: 'menu:new' },
        ],
        [{ text: '⚙ detener', callback_data: 'menu:stop' }],
      ],
    },
  });
}

export async function sendModels(T, chatId) {
  const sessionId = activeSessionId(T, chatId);
  const session = sessionId ? T.ctx.store.getSession(sessionId) : null;
  const providerId = session?.provider || T.ctx.effectiveProviderId();
  const models = await listProviderModels({
    ...T.ctx.providerSettings(providerId),
    apiKey: T.ctx.apiKeyFor(providerId),
  }).catch(() => []);

  const current = session?.model || T.ctx.effectiveModel();
  if (!models?.length) return send(T, chatId, 'No pude listar modelos. Usá /model <id>.');
  const capped = models.slice(0, 12);
  T.modelChoices.set(String(chatId), capped.map((m) => m.id));
  const rows = capped.map((m, i) => [
    { text: `${m.id === current ? '? ' : ''}${m.label || m.id}`, callback_data: `model:${i}` },
  ]);
  rows.push([{ text: '< panel', callback_data: 'menu:home' }]);
  await send(T, chatId, `Modelos de ${providerId} (elegí uno):`, { reply_markup: { inline_keyboard: rows } });
  if (models.length > capped.length) {
    send(T, chatId, `Hay ${models.length} modelos; mostré 12. Para otro, usá /model <id>.`).catch(() => {});
  }
}

export async function sendProviders(T, chatId) {
  const custom = T.ctx.customProviderDefs?.() ?? [];
  const ids = [...new Set([...PROVIDER_META.map((p) => p.id), ...custom.map((p) => p.id)])];
  const current = T.ctx.effectiveProviderId();
  const rows = ids.map((id) => [{ text: `${id === current ? '? ' : ''}${id}`, callback_data: `provider:${id}` }]);
  rows.push([{ text: '< panel', callback_data: 'menu:home' }]);
  await send(T, chatId, 'Proveedores (elegí uno):', { reply_markup: { inline_keyboard: rows } });
}

export async function handleCommand(T, chatId, text) {
  const [raw, ...rest] = text.slice(1).split(/\s+/);
  const cmd = raw.toLowerCase();
  const arg = rest.join(' ').trim();
  const sessionId = activeSessionId(T, chatId);
  if (cmd === 'start') {
    if (sessionId) {
      return send(T, chatId, `Hola. Proyecto actual: «${projectLabel(T.ctx.store.getSession(sessionId))}».\n\n${HELP}`);
    }
    return sendProjectPicker(T, chatId, { text: 'Hola. ¿En qué proyecto vas a trabajar?' });
  }
  if (cmd === 'help' || cmd === 'ayuda') return send(T, chatId, HELP);
  if (cmd === 'menu' || cmd === 'panel' || cmd === 'config') return sendMenu(T, chatId);
  if (cmd === 'new' || cmd === 'nueva') {
    T.ctx.store.setSetting(T.sessionKey(chatId), null);
    T.pendingInputs.delete(String(chatId));
    return sendProjectPicker(T, chatId, { text: 'Nueva sesión. ¿En qué proyecto vas a trabajar?' });
  }
  if (cmd === 'proyecto' || cmd === 'proyectos' || cmd === 'project') {
    if (!arg) return sendProjectPicker(T, chatId);
    const projectPath = resolveProjectArg(T, arg);
    if (!projectPath) {
      return send(T, chatId, `No encontré el proyecto "${arg}". Usá /proyecto sin argumento para ver la lista.`);
    }
    return selectProject(T, chatId, projectPath);
  }
  if (cmd === 'status') {
    const session = sessionId ? T.ctx.store.getSession(sessionId) : null;
    return send(
      T,
      chatId,
      `proyecto: ${session ? projectLabel(session) : '-'}\nproveedor: ${session?.provider || T.ctx.effectiveProviderId()}\nmodelo: ${session?.model || T.ctx.effectiveModel() || '-'}\nmodo: ${T.ctx.effectiveMode()}\nsolo lo pedido: ${T.ctx.store.getSetting('strictScope') === true ? 'sí' : 'no'}\nsesión: ${session?.title || '-'}`,
    );
  }
  if (cmd === 'resumen' || cmd === 'resume') {
    if (!sessionId) return send(T, chatId, 'No hay una conversación todavía. Elegí un proyecto con /proyecto.');
    const data = await resumirSesion(T, sessionId).catch((error) => ({ error: error.message }));
    if (data.error) return send(T, chatId, `No pude resumir: ${data.error}`);
    return send(T, chatId, `?📝 Resumen\n\n${data.summary}`);
  }
  if (cmd === 'audioresumen' || cmd === 'audio-resumen') {
    if (!sessionId) return send(T, chatId, 'No hay una conversación todavía. Elegí un proyecto con /proyecto.');
    await send(T, chatId, '?📝 Preparando el resumen.');
    const data = await resumirSesion(T, sessionId).catch((error) => ({ error: error.message }));
    if (data.error) return send(T, chatId, `No pude resumir: ${data.error}`);
    await send(T, chatId, `?📝 Resumen\n\n${data.summary}`);
    return enviarNotaDeVoz(T, chatId, data.summary);
  }
  if (cmd === 'model' || cmd === 'modelo') {
    if (!arg) return sendModels(T, chatId);
    T.ctx.store.setSetting('activeModel', arg);
    if (sessionId) T.ctx.store.touchSession(sessionId, { model: arg });
    return send(T, chatId, `modelo: ${arg}`);
  }
  if (cmd === 'provider' || cmd === 'proveedor') {
    if (!arg) return sendProviders(T, chatId);
    T.ctx.store.setSetting('activeProvider', arg);
    if (sessionId) T.ctx.store.touchSession(sessionId, { provider: arg });
    return send(T, chatId, `proveedor: ${arg}`);
  }
  if (cmd === 'mode' || cmd === 'modo') {
    if (!arg) return sendMenu(T, chatId);
    const id = arg.toLowerCase() === 'build' ? 'agent' : arg.toLowerCase();
    T.ctx.store.setSetting('activeMode', resolveMode(id).id);
    return send(T, chatId, `modo: ${resolveMode(id).label}`);
  }
  if (cmd === 'stop' || cmd === 'parar') {
    T.controllers.get(String(chatId))?.abort();
    return send(T, chatId, 'Cancelando.');
  }
  if (cmd === 'estricto') {
    const current = T.ctx.store.getSetting('strictScope') === true;
    const value = arg ? /^(on|si|sí|1|true)$/i.test(arg) : !current;
    T.ctx.store.setSetting('strictScope', value);
    return send(T, chatId, `solo lo pedido: ${value ? 'activado' : 'desactivado'}`);
  }
  return send(T, chatId, `Comando desconocido: /${cmd}.\n\n${HELP}`);
}

export async function handleVoice(T, chatId, voice) {
  await send(T, chatId, '?📝 Transcribiendo.');
  try {
    const buffer = await downloadFile(T.token, voice.file_id);
    const text = await transcribe(T, buffer, voice.file_name || 'audio.ogg');
    if (!text) return send(T, chatId, 'No pude transcribir el audio.');
    await send(T, chatId, `?? ${text}`);
    return deliver(T, chatId, text);
  } catch (error) {
    return send(T, chatId, `No pude procesar el audio: ${error.message}`);
  }
}

/** Entrega un mensaje: si no hay proyecto elegido, primero pregunta cuál. */
export async function deliver(T, chatId, input, images = []) {
  if (!activeSessionId(T, chatId)) {
    T.pendingInputs.set(String(chatId), { input, images });
    return sendProjectPicker(T, chatId);
  }
  return run(T, chatId, input, images);
}

export async function handleMessage(T, message) {
  const chatId = String(message.chat.id);
  if (!T.authorized(chatId)) {
    await send(T, chatId, `No autorizado. Tu chat id es ${chatId}; agregalo a telegram.allowedChatIds para habilitarlo.`);
    return;
  }
  const text = String(message.text ?? message.caption ?? '').trim();
  if (text.startsWith('/')) {
    await handleCommand(T, chatId, text);
    return;
  }
  if (message.voice || message.audio) {
    await handleVoice(T, chatId, message.voice ?? message.audio);
    return;
  }
  if (message.photo?.length) {
    try {
      const largest = message.photo[message.photo.length - 1];
      const buffer = await downloadFile(T.token, largest.file_id);
      const dataUrl = `data:image/jpeg;base64,${buffer.toString('base64')}`;
      await deliver(T, chatId, text || '(imagen)', [dataUrl]);
    } catch (error) {
      await send(T, chatId, `No pude procesar la imagen: ${error.message}`);
    }
    return;
  }
  if (text) await deliver(T, chatId, text);
}

export async function handleCallback(T, query) {
  const chatId = String(query.message?.chat.id ?? '');
  const [kind, a, b] = String(query.data ?? '').split(':');
  let toast = '';

  if (kind === 'perm') {
    const all = b === 'all';
    const allow = b === 'allow' || all;
    // `decide` devuelve false si el permiso expiro o ya se resolvio. Antes se
    // ignoraba: el mensaje viejo de Telegram contestaba "Permitido" y no pasaba
    // nada, y "Permitir todo" activaba el auto-approve de la sesion por un askId
    // que ya no existia. El boton tiene que decir la verdad.
    const decidido = T.ctx.approvals.decide(a, allow);
    const sessionId = T.askSessions.get(a);
    if (sessionId) T.askSessions.delete(a);
    if (!decidido) {
      toast = 'Ese permiso ya no está vigente';
    } else {
      if (all && sessionId) T.ctx.setAutoApprove?.(sessionId, true);
      toast = all ? 'Permitidos todos' : allow ? 'Permitido' : 'Denegado';
    }
  } else if (kind === 'proj') {
    if (a === 'root') {
      await selectProject(T, chatId, projectRoot(T));
      toast = 'Proyecto elegido';
    } else {
      const choice = (T.projectChoices.get(chatId) ?? [])[Number(a)];
      if (choice) {
        await selectProject(T, chatId, choice.path);
        toast = `Proyecto ${choice.name}`;
      } else {
        toast = 'Elegí de nuevo';
      }
    }
  } else if (kind === 'mode') {
    T.ctx.store.setSetting('activeMode', resolveMode(a).id);
    toast = `Modo ${resolveMode(a).label}`;
  } else if (kind === 'provider') {
    T.ctx.store.setSetting('activeProvider', a);
    const sid = activeSessionId(T, chatId);
    if (sid) T.ctx.store.touchSession(sid, { provider: a });
    toast = `Proveedor ${a}`;
  } else if (kind === 'model') {
    const id = (T.modelChoices.get(chatId) ?? [])[Number(a)];
    if (id) {
      T.ctx.store.setSetting('activeModel', id);
      const sid = activeSessionId(T, chatId);
      if (sid) T.ctx.store.touchSession(sid, { model: id });
      toast = `Modelo ${id}`;
    }
  } else if (kind === 'menu') {
    if (a === 'models') await sendModels(T, chatId);
    else if (a === 'providers') await sendProviders(T, chatId);
    else if (a === 'home') await sendMenu(T, chatId);
    else if (a === 'project') await sendProjectPicker(T, chatId, { text: 'Elegí el proyecto:' });
    else if (a === 'new') {
      T.ctx.store.setSetting(T.sessionKey(chatId), null);
      T.pendingInputs.delete(String(chatId));
      await sendProjectPicker(T, chatId, { text: 'Nueva sesión. ¿En qué proyecto vas a trabajar?' });
    } else if (a === 'stop') {
      T.controllers.get(chatId)?.abort();
      await send(T, chatId, 'Cancelando.');
    }
    toast = 'ok';
  }

  await tg(T.token, 'answerCallbackQuery', { callback_query_id: query.id, text: toast }).catch(() => null);
  // Solo los permisos cierran su tarjeta; el panel conserva los botones.
  if (kind === 'perm' && query.message) {
    await tg(T.token, 'editMessageReplyMarkup', {
      chat_id: query.message.chat.id,
      message_id: query.message.message_id,
    }).catch(() => null);
  }
}

export { HELP };
