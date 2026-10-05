// Capa de canales de mensajeria. Hoy implementa Telegram; la interfaz comun
// (`stop`, `notify`) permite sumar otros proveedores mas adelante. El manager
// permite recargar los canales en caliente tras cambiar la configuracion.

import { startTelegramChannel } from './telegram.js';

function tokenHint(token) {
  const value = String(token ?? '');
  if (!value) return '';
  if (value.includes('•')) return value;
  return value.length <= 6 ? '••••' : `••••${value.slice(-4)}`;
}

function parseAllowed(raw) {
  if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
  return String(raw ?? '')
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Crea el manager de canales. `load()` arranca (o reinicia) los canales segun
 * la config efectiva (app.json + tamnora.json + entorno), `status()` la resume
 * y `stop()` los baja.
 */
export function createChannelsManager(ctx, { log = () => {}, enabled = true } = {}) {
  let active = null;

  // app.json (global) es la base; tamnora.json solo pisa con valores definidos
  // (evita que sus defaults vacios borren lo guardado desde la consola).
  const readConfig = () => {
    const app = ctx.app?.telegram ?? {};
    const cfg = ctx.config?.telegram ?? {};
    const tg = { ...app };
    if (cfg.token) tg.token = cfg.token;
    if (Array.isArray(cfg.allowedChatIds) && cfg.allowedChatIds.length) tg.allowedChatIds = cfg.allowedChatIds;
    if (cfg.transcribeModel) tg.transcribeModel = cfg.transcribeModel;
    if (cfg.transcribeProvider) tg.transcribeProvider = cfg.transcribeProvider;
    return tg;
  };

  function effective() {
    const tg = readConfig();
    const token = tg.token || process.env.TAMNORA_TELEGRAM_TOKEN || '';
    const allowedChatIds = parseAllowed(tg.allowedChatIds ?? process.env.TAMNORA_TELEGRAM_CHAT_IDS ?? []);
    return {
      token,
      allowedChatIds,
      transcribeModel: tg.transcribeModel,
      transcribeProvider: tg.transcribeProvider,
    };
  }

  function stop() {
    active?.unsubscribe?.();
    for (const channel of active?.channels ?? []) channel.stop?.();
    active = null;
    ctx.telegram = false;
  }

  function load() {
    stop();
    if (!enabled) return { enabled: false, channels: [] };
    const { token, allowedChatIds, transcribeModel, transcribeProvider } = effective();
    const channels = [];
    const telegram = startTelegramChannel(ctx, { token, allowedChatIds, transcribeModel, transcribeProvider, log });
    if (telegram) channels.push(telegram);
    const unsubscribe = ctx.runs?.subscribeAll?.((sessionId, event) => {
      for (const channel of channels) {
        try {
          channel.notify?.(sessionId, event);
        } catch {
          // un canal caido no debe frenar el run
        }
      }
    });
    active = { channels, unsubscribe };
    ctx.telegram = channels.length > 0;
    return { enabled: ctx.telegram, channels };
  }

  function status() {
    const { token, allowedChatIds, transcribeModel, transcribeProvider } = effective();
    return {
      tokenSet: Boolean(token),
      tokenHint: tokenHint(token),
      allowedChatIds,
      transcribeModel: transcribeModel || 'whisper-1',
      transcribeProvider: transcribeProvider || '',
      running: Boolean(active && active.channels.length),
    };
  }

  return { load, stop, status, readConfig };
}
