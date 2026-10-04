// Canal de Telegram: long polling (no necesita URL publica) con soporte de
// texto, imagenes, notas de voz (transcripcion) y aprobaciones por botones
// inline. Cada chat mapea a una sesion del harness.

import { randomUUID } from 'node:crypto';
import { runAgent, createTools, resolveMode, summarizeToolCall } from '../core.js';
import { resolveExistingDir } from '../workspace.js';

const API = 'https://api.telegram.org';

const HELP = [
  'Tamnora Harness — bot',
  '',
  '/new — nueva sesión',
  '/status — proveedor, modelo, modo y sesión',
  '/model <id> — cambia el modelo',
  '/provider <id> — cambia el proveedor',
  '/mode plan|build — cambia el modo',
  '/stop — cancela la respuesta en curso',
  '/help — esta ayuda',
  '',
  'Podés mandar texto, imágenes o notas de voz.',
].join('\n');

async function tg(token, method, payload) {
  const res = await fetch(`${API}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload ?? {}),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!data?.ok) {
    const error = new Error(data?.description || `HTTP ${res.status}`);
    error.status = res.status;
    throw error;
  }
  return data.result;
}

async function downloadFile(token, fileId) {
  const file = await tg(token, 'getFile', { file_id: fileId });
  const res = await fetch(`${API}/file/bot${token}/${file.file_path}`);
  if (!res.ok) throw new Error(`no se pudo bajar el archivo (HTTP ${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

function splitMessage(text, max = 3900) {
  const value = String(text ?? '').trim() || '(sin texto)';
  const parts = [];
  for (let i = 0; i < value.length; i += max) parts.push(value.slice(i, i + max));
  return parts;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Arranca el canal de Telegram. Devuelve `{ stop, notify }` o `null` sin token.
 */
export function startTelegramChannel(ctx, { token, allowedChatIds = [], transcribeModel = 'whisper-1', log = () => {} } = {}) {
  if (!token) return null;
  const allowed = new Set(allowedChatIds.map(String));
  const controllers = new Map();
  const ownSessions = new Set();
  let running = true;
  let offset = 0;

  const authorized = (chatId) => allowed.size > 0 && allowed.has(String(chatId));
  const sessionKey = (chatId) => `telegram:chat:${chatId}`;
  const reverseKey = (sessionId) => `telegram:session:${sessionId}`;

  async function send(chatId, text, extra = {}) {
    let first = null;
    for (const chunk of splitMessage(text)) {
      const result = await tg(token, 'sendMessage', { chat_id: chatId, text: chunk, disable_web_page_preview: true, ...extra });
      if (!first) first = result;
    }
    return first;
  }

  async function edit(chatId, messageId, text) {
    const parts = splitMessage(text);
    await tg(token, 'editMessageText', { chat_id: chatId, message_id: messageId, text: parts[0], disable_web_page_preview: true }).catch(() => null);
    for (let i = 1; i < parts.length; i++) {
      await tg(token, 'sendMessage', { chat_id: chatId, text: parts[i], disable_web_page_preview: true }).catch(() => null);
    }
  }

  function ensureSession(chatId) {
    const key = sessionKey(chatId);
    let sessionId = ctx.store.getSetting(key);
    if (!sessionId || !ctx.store.getSession(sessionId)) {
      sessionId = ctx.store.createSession({
        title: `Telegram ${chatId}`,
        provider: ctx.effectiveProviderId(),
        model: ctx.effectiveModel(),
        cwd: ctx.cwd,
        meta: { telegramChatId: String(chatId) },
      });
      ctx.store.setSetting(key, sessionId);
    }
    ctx.store.setSetting(reverseKey(sessionId), String(chatId));
    return sessionId;
  }

  async function transcribe(buffer, filename) {
    const providerId = ctx.effectiveProviderId();
    const baseUrl = (ctx.providerSettings(providerId).baseUrl || '').replace(/\/+$/, '');
    const apiKey = ctx.apiKeyFor(providerId);
    if (!baseUrl) throw new Error('el proveedor no tiene baseUrl para transcribir');
    const form = new FormData();
    form.append('file', new Blob([buffer]), filename);
    form.append('model', transcribeModel);
    const res = await fetch(`${baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      body: form,
    });
    if (!res.ok) throw new Error(`transcripción falló (HTTP ${res.status})`);
    const data = await res.json();
    return String(data.text ?? '').trim();
  }

  async function run(chatId, input, images = []) {
    const sessionId = ensureSession(chatId);
    const session = ctx.store.getSession(sessionId);
    const providerId = session.provider || ctx.effectiveProviderId();
    const model = session.model || ctx.effectiveModel();
    if (!model) {
      await send(chatId, 'Falta el modelo. Usá /model <id> o configurá uno en Ajustes.');
      return;
    }
    const mode = resolveMode(ctx.effectiveMode());
    const cwd = resolveExistingDir(session.cwd || ctx.cwd);
    const history = ctx.store.getMessages(sessionId);

    let mcp = null;
    try {
      mcp = await ctx.getMcp();
    } catch {
      mcp = null;
    }

    const onAsk = async (name, args) => {
      const askId = randomUUID();
      const preview = JSON.stringify(args ?? {}).slice(0, 300);
      await send(chatId, `⚠ Permiso para ${name}\n${preview}`, {
        reply_markup: {
          inline_keyboard: [
            [
              { text: 'Permitir', callback_data: `perm:${askId}:allow` },
              { text: 'Denegar', callback_data: `perm:${askId}:deny` },
            ],
          ],
        },
      });
      return ctx.approvals.ask(askId);
    };

    const local = createTools({
      root: cwd,
      enabled: mode.tools ?? undefined,
      permissions: ctx.config.permissions,
      yes: false,
      onAsk,
      mcp,
    });
    const exposeAdmin = !mode.tools;
    const admin = ctx.agentTools;
    const definitions = exposeAdmin ? [...local.definitions, ...admin.definitions] : local.definitions;
    const execute = (name, args, context) =>
      exposeAdmin && admin.handles(name)
        ? admin.execute(name, args, { approve: onAsk })
        : local.execute(name, args, context);
    const { provider, config } = ctx.resolveProvider({
      ...ctx.providerSettings(providerId),
      apiKey: ctx.apiKeyFor(providerId),
    });
    const basePrompt = await ctx.systemPromptFor(cwd);
    const userMessage = images.length
      ? { role: 'user', content: [{ type: 'text', text: input }, ...images.map((url) => ({ type: 'image_url', image_url: { url } }))] }
      : { role: 'user', content: input };
    const messages = [
      { role: 'system', content: mode.systemPrompt ? `${basePrompt}\n\n${mode.systemPrompt}` : basePrompt },
      ...history,
      userMessage,
    ];

    const controller = new AbortController();
    controllers.set(String(chatId), controller);
    ownSessions.add(sessionId);
    const message = await send(chatId, '…');
    let full = '';
    let activity = '';
    let lastEdit = 0;

    const render = () => {
      const body = full.trim();
      const suffix = activity ? `\n\n— ${activity}` : '';
      return `${body || '…'}${suffix}`;
    };

    try {
      await tg(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => null);
      const result = await runAgent({
        provider,
        config,
        model,
        messages,
        tools: definitions,
        execute,
        signal: controller.signal,
        maxRounds: ctx.config.maxRounds,
        onEvent(event) {
          if (event.type === 'text') {
            full = event.full;
          } else if (event.type === 'tool_call') {
            activity = `${event.name} ${summarizeToolCall(event.name, event.args)}`.trim();
          } else if (event.type === 'tool_result') {
            activity = `${event.name} ✓`;
          } else {
            return;
          }
          const now = Date.now();
          if (now - lastEdit > 1200) {
            lastEdit = now;
            edit(chatId, message.message_id, render());
          }
        },
      });
      await edit(chatId, message.message_id, result.content?.trim() || full || '(sin texto)');
      ctx.store.addMessages(sessionId, result.messages.slice(messages.length));
      ctx.store.touchSession(sessionId, { provider: providerId, model });
    } catch (error) {
      await edit(chatId, message.message_id, error?.name === 'AbortError' ? 'Cancelado.' : `Error: ${error?.message ?? error}`);
    } finally {
      controllers.delete(String(chatId));
      ownSessions.delete(sessionId);
      mcp?.close?.();
    }
  }

  async function handleCommand(chatId, text) {
    const [raw, ...rest] = text.slice(1).split(/\s+/);
    const cmd = raw.toLowerCase();
    const arg = rest.join(' ').trim();
    const sessionId = ctx.store.getSetting(sessionKey(chatId));
    if (cmd === 'start' || cmd === 'help' || cmd === 'ayuda') return send(chatId, HELP);
    if (cmd === 'new' || cmd === 'nueva') {
      ctx.store.setSetting(sessionKey(chatId), null);
      return send(chatId, 'Nueva sesión. Mandá tu mensaje.');
    }
    if (cmd === 'status') {
      const session = sessionId ? ctx.store.getSession(sessionId) : null;
      return send(
        chatId,
        `proveedor: ${session?.provider || ctx.effectiveProviderId()}\nmodelo: ${session?.model || ctx.effectiveModel() || '—'}\nmodo: ${ctx.effectiveMode()}\nsesión: ${session?.title || '—'}`
      );
    }
    if (cmd === 'model') {
      if (!arg) return send(chatId, `modelo actual: ${ctx.effectiveModel() || '—'}`);
      ctx.store.setSetting('activeModel', arg);
      if (sessionId) ctx.store.touchSession(sessionId, { model: arg });
      return send(chatId, `modelo: ${arg}`);
    }
    if (cmd === 'provider') {
      if (!arg) return send(chatId, `proveedor actual: ${ctx.effectiveProviderId()}`);
      ctx.store.setSetting('activeProvider', arg);
      if (sessionId) ctx.store.touchSession(sessionId, { provider: arg });
      return send(chatId, `proveedor: ${arg}`);
    }
    if (cmd === 'mode' || cmd === 'modo') {
      if (!arg) return send(chatId, `modo actual: ${ctx.effectiveMode()}`);
      const id = arg.toLowerCase() === 'build' ? 'agent' : arg.toLowerCase();
      ctx.store.setSetting('activeMode', resolveMode(id).id);
      return send(chatId, `modo: ${resolveMode(id).label}`);
    }
    if (cmd === 'stop' || cmd === 'parar') {
      controllers.get(String(chatId))?.abort();
      return send(chatId, 'Cancelando…');
    }
    return send(chatId, `Comando desconocido: /${cmd}.\n\n${HELP}`);
  }

  async function handleVoice(chatId, voice) {
    await send(chatId, '🎧 Transcribiendo…');
    try {
      const buffer = await downloadFile(token, voice.file_id);
      const text = await transcribe(buffer, voice.file_name || 'audio.ogg');
      if (!text) return send(chatId, 'No pude transcribir el audio.');
      await send(chatId, `📝 ${text}`);
      return run(chatId, text);
    } catch (error) {
      return send(chatId, `No pude procesar el audio: ${error.message}`);
    }
  }

  async function handleMessage(message) {
    const chatId = String(message.chat.id);
    if (!authorized(chatId)) {
      await send(chatId, `No autorizado. Tu chat id es ${chatId}; agregalo a telegram.allowedChatIds para habilitarlo.`);
      return;
    }
    const text = String(message.text ?? message.caption ?? '').trim();
    if (text.startsWith('/')) {
      await handleCommand(chatId, text);
      return;
    }
    if (message.voice || message.audio) {
      await handleVoice(chatId, message.voice ?? message.audio);
      return;
    }
    if (message.photo?.length) {
      try {
        const largest = message.photo[message.photo.length - 1];
        const buffer = await downloadFile(token, largest.file_id);
        const dataUrl = `data:image/jpeg;base64,${buffer.toString('base64')}`;
        await run(chatId, text || '(imagen)', [dataUrl]);
      } catch (error) {
        await send(chatId, `No pude procesar la imagen: ${error.message}`);
      }
      return;
    }
    if (text) await run(chatId, text);
  }

  async function handleCallback(query) {
    const [_, askId, action] = String(query.data ?? '').split(':');
    if (askId) ctx.approvals.decide(askId, action === 'allow');
    await tg(token, 'answerCallbackQuery', { callback_query_id: query.id, text: action === 'allow' ? 'Permitido' : 'Denegado' }).catch(() => null);
    if (query.message) {
      await tg(token, 'editMessageReplyMarkup', { chat_id: query.message.chat.id, message_id: query.message.message_id }).catch(() => null);
    }
  }

  async function loop() {
    while (running) {
      let updates = [];
      try {
        updates = await tg(token, 'getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] });
      } catch (error) {
        if (error.status === 401 || error.status === 404) {
          log(`telegram: token inválido (${error.message}); se detiene el bot.`);
          running = false;
          return;
        }
        await sleep(3000);
        continue;
      }
      for (const update of updates) {
        offset = update.update_id + 1;
        if (update.message) handleMessage(update.message).catch((error) => log(`telegram: ${error?.message ?? error}`));
        else if (update.callback_query) handleCallback(update.callback_query).catch((error) => log(`telegram: ${error?.message ?? error}`));
      }
    }
  }

  loop().catch((error) => log(`telegram: ${error?.message ?? error}`));

  return {
    id: 'telegram',
    stop() {
      running = false;
      for (const controller of controllers.values()) controller.abort();
      controllers.clear();
    },
    /** Avisa a un chat vinculado sobre un run de otra interfaz (p.ej. la consola). */
    notify(sessionId, event) {
      if (ownSessions.has(sessionId)) return;
      const chatId = ctx.store.getSetting(reverseKey(sessionId));
      if (!chatId) return;
      if (event.type === 'done') {
        send(chatId, `✅ Sesión terminada.\n\n${String(event.data?.content ?? '').slice(0, 3500)}`).catch(() => {});
      } else if (event.type === 'error') {
        send(chatId, `✗ Error en la sesión: ${event.data?.message ?? ''}`).catch(() => {});
      } else if (event.type === 'agent_end') {
        send(chatId, `🤖 Subagente ${event.data?.status}: ${String(event.data?.content ?? '').slice(0, 1500)}`).catch(() => {});
      } else if (event.type === 'permission') {
        const askId = event.data?.askId;
        if (!askId) return;
        send(chatId, `⚠ Permiso para ${event.data?.name ?? 'una tool'} (desde la consola)`, {
          reply_markup: {
            inline_keyboard: [
              [
                { text: 'Permitir', callback_data: `perm:${askId}:allow` },
                { text: 'Denegar', callback_data: `perm:${askId}:deny` },
              ],
            ],
          },
        }).catch(() => {});
      }
    },
  };
}
