// Capa de canales de mensajeria. Hoy implementa Telegram; la interfaz comun
// (`stop`, `notify`) permite sumar otros proveedores mas adelante.

import { startTelegramChannel } from './telegram.js';

/**
 * Arranca los canales configurados y los suscribe a los eventos de los runs
 * para avisar a los chats vinculados (por ejemplo, de la consola).
 */
export function startChannels(ctx, { log = () => {} } = {}) {
  const tgConfig = { ...(ctx.app?.telegram ?? {}), ...(ctx.config?.telegram ?? {}) };
  const token = tgConfig.token || process.env.TAMNORA_TELEGRAM_TOKEN || '';
  const rawAllow = tgConfig.allowedChatIds ?? process.env.TAMNORA_TELEGRAM_CHAT_IDS ?? [];
  const allowedChatIds = Array.isArray(rawAllow) ? rawAllow : String(rawAllow).split(/[,\s]+/).filter(Boolean);

  const channels = [];
  const telegram = startTelegramChannel(ctx, {
    token,
    allowedChatIds,
    transcribeModel: tgConfig.transcribeModel,
    log,
  });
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

  return {
    channels,
    enabled: channels.length > 0,
    stop() {
      unsubscribe?.();
      for (const channel of channels) channel.stop?.();
    },
  };
}
