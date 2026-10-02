import { runAgent, createTools, resolveMode } from './core.js';
import { resolveExistingDir } from './workspace.js';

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
  'Cualquier otro texto se envía al agente.',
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

function splitMessage(text, max = 3900) {
  const value = String(text ?? '').trim() || '(sin texto)';
  const parts = [];
  for (let i = 0; i < value.length; i += max) parts.push(value.slice(i, i + max));
  return parts;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Bot de Telegram por long polling (no necesita URL publica). Los chats
 * autorizados conversan con el mismo engine del harness; cada chat mapea a una
 * sesion. Devuelve `{ stop }` o `null` si no hay token.
 */
export function startTelegramBot(ctx, { token, allowedChatIds = [], log = () => {} } = {}) {
  if (!token) return null;
  const allowed = new Set(allowedChatIds.map(String));
  const controllers = new Map();
  let running = true;
  let offset = 0;

  const authorized = (chatId) => allowed.size > 0 && allowed.has(String(chatId));
  const sessionKey = (chatId) => `telegram:chat:${chatId}`;

  async function send(chatId, text) {
    let first = null;
    for (const chunk of splitMessage(text)) {
      const result = await tg(token, 'sendMessage', { chat_id: chatId, text: chunk, disable_web_page_preview: true });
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
    return sessionId;
  }

  async function run(chatId, input) {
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

    const local = createTools({
      root: cwd,
      enabled: mode.tools ?? undefined,
      permissions: ctx.config.permissions,
      yes: false,
      mcp,
    });
    const exposeAdmin = !mode.tools;
    const admin = ctx.agentTools;
    const definitions = exposeAdmin ? [...local.definitions, ...admin.definitions] : local.definitions;
    const execute = (name, args, context) =>
      exposeAdmin && admin.handles(name)
        ? admin.execute(name, args, { approve: async () => false })
        : local.execute(name, args, context);
    const { provider, config } = ctx.resolveProvider({
      ...ctx.providerSettings(providerId),
      apiKey: ctx.apiKeyFor(providerId),
    });
    const basePrompt = await ctx.systemPromptFor(cwd);
    const messages = [
      { role: 'system', content: mode.systemPrompt ? `${basePrompt}\n\n${mode.systemPrompt}` : basePrompt },
      ...history,
      { role: 'user', content: input },
    ];

    const controller = new AbortController();
    controllers.set(String(chatId), controller);
    const message = await send(chatId, '…');
    let full = '';
    let lastEdit = 0;

    try {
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
          if (event.type !== 'text') return;
          full = event.full;
          const now = Date.now();
          if (now - lastEdit > 1200) {
            lastEdit = now;
            edit(chatId, message.message_id, full || '…');
          }
        },
      });
      await edit(chatId, message.message_id, result.content?.trim() || full || '(sin texto)');
      const newMessages = result.messages.slice(1 + history.length);
      ctx.store.addMessages(sessionId, newMessages);
      ctx.store.touchSession(sessionId, { provider: providerId, model });
    } catch (error) {
      await edit(chatId, message.message_id, error?.name === 'AbortError' ? 'Cancelado.' : `Error: ${error?.message ?? error}`);
    } finally {
      controllers.delete(String(chatId));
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

  async function handleMessage(message) {
    const chatId = String(message.chat.id);
    if (!authorized(chatId)) {
      await send(chatId, `No autorizado. Tu chat id es ${chatId}; agregalo a telegram.allowedChatIds para habilitarlo.`);
      return;
    }
    const text = String(message.text ?? '').trim();
    if (!text) return;
    if (text.startsWith('/')) return handleCommand(chatId, text);
    return run(chatId, text);
  }

  async function loop() {
    while (running) {
      let updates = [];
      try {
        updates = await tg(token, 'getUpdates', { offset, timeout: 25, allowed_updates: ['message'] });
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
        if (update.message?.text) {
          handleMessage(update.message).catch((error) => log(`telegram: ${error?.message ?? error}`));
        }
      }
    }
  }

  // Arranca en segundo plano; no bloquea el server.
  loop().catch((error) => log(`telegram: ${error?.message ?? error}`));

  return {
    stop() {
      running = false;
      for (const controller of controllers.values()) controller.abort();
      controllers.clear();
    },
  };
}
