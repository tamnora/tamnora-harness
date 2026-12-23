// Capa de canales de mensajeria. Hoy implementa Telegram (long polling), correo
// (IMAP/SMTP) y WhatsApp (solo avisos, Cloud API). La interfaz comun (`stop`,
// `notify`) permite sumar otros proveedores mas adelante. El manager permite
// recargar los canales en caliente tras cambiar la configuracion.

import { startTelegramChannel } from './telegram.js';
import { startEmailChannel } from './email.js';
import { startWhatsAppChannel } from './whatsapp.js';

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

const NOTIFY_EVENTS = ['done', 'error', 'permission', 'agent'];

/** Avisos por Telegram: interruptor global + que eventos llegan. */
export function sanitizeNotify(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const notify = { enabled: value.enabled === true };
  for (const key of NOTIFY_EVENTS) notify[key] = value[key] !== false;
  return notify;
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
    if (cfg.notify) tg.notify = cfg.notify;
    return tg;
  };

  const readEmailConfig = () => {
    const app = ctx.app?.email ?? {};
    const cfg = ctx.config?.email ?? {};
    const email = { ...app };
    for (const field of ['user', 'password', 'from', 'folder', 'allowedFrom', 'notify']) {
      if (cfg[field] !== undefined && cfg[field] !== '' && cfg[field] !== null) email[field] = cfg[field];
    }
    if (cfg.pollSeconds) email.pollSeconds = cfg.pollSeconds;
    if (cfg.imap?.host) email.imap = { ...(email.imap ?? {}), ...cfg.imap };
    if (cfg.smtp?.host) email.smtp = { ...(email.smtp ?? {}), ...cfg.smtp };
    return email;
  };

  const readWhatsAppConfig = () => {
    const app = ctx.app?.whatsapp ?? {};
    const cfg = ctx.config?.whatsapp ?? {};
    const whatsapp = { ...app };
    for (const field of ['token', 'phoneNumberId', 'to', 'notify']) {
      if (cfg[field] !== undefined && cfg[field] !== '' && cfg[field] !== null) whatsapp[field] = cfg[field];
    }
    return whatsapp;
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
      notify: sanitizeNotify(tg.notify),
    };
  }

  function effectiveEmail() {
    const email = readEmailConfig();
    const password = email.password || process.env.TAMNORA_EMAIL_PASSWORD || '';
    const user = email.user || process.env.TAMNORA_EMAIL_USER || '';
    return {
      imap: { host: email.imap?.host ?? '', port: Number(email.imap?.port) || 993, secure: email.imap?.secure !== false },
      smtp: { host: email.smtp?.host ?? '', port: Number(email.smtp?.port) || 0, secure: email.smtp?.secure !== false },
      user,
      password,
      from: email.from ?? '',
      allowedFrom: parseAllowed(email.allowedFrom ?? process.env.TAMNORA_EMAIL_ALLOWED ?? []),
      folder: email.folder || 'INBOX',
      pollSeconds: Number(email.pollSeconds) || 30,
      notify: sanitizeNotify(email.notify),
    };
  }

  function effectiveWhatsApp() {
    const wa = readWhatsAppConfig();
    return {
      token: wa.token || process.env.TAMNORA_WHATSAPP_TOKEN || '',
      phoneNumberId: wa.phoneNumberId || process.env.TAMNORA_WHATSAPP_PHONE_ID || '',
      to: parseAllowed(wa.to ?? process.env.TAMNORA_WHATSAPP_TO ?? []),
      notify: sanitizeNotify(wa.notify),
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
    const { token, allowedChatIds, transcribeModel, transcribeProvider, notify } = effective();
    const channels = [];
    const telegram = startTelegramChannel(ctx, {
      token,
      allowedChatIds,
      transcribeModel,
      transcribeProvider,
      notify,
      log,
    });
    if (telegram) channels.push(telegram);
    const email = startEmailChannel(ctx, { ...effectiveEmail(), log });
    if (email) channels.push(email);
    const whatsapp = startWhatsAppChannel(ctx, { ...effectiveWhatsApp(), log });
    if (whatsapp) channels.push(whatsapp);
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

  function running(id) {
    return Boolean(active?.channels?.some((channel) => channel.id === id));
  }

  function status() {
    const { token, allowedChatIds, transcribeModel, transcribeProvider, notify } = effective();
    const email = effectiveEmail();
    const wa = effectiveWhatsApp();
    return {
      telegram: {
        tokenSet: Boolean(token),
        tokenHint: tokenHint(token),
        allowedChatIds,
        transcribeModel: transcribeModel || 'whisper-1',
        transcribeProvider: transcribeProvider || '',
        notify,
        running: running('telegram'),
      },
      email: {
        configured: Boolean(email.imap.host && email.user && email.password),
        user: email.user,
        imapHost: email.imap.host,
        imapPort: email.imap.port,
        imapSecure: email.imap.secure,
        smtpHost: email.smtp.host,
        smtpPort: email.smtp.port || (email.smtp.secure ? 465 : 587),
        smtpSecure: email.smtp.secure,
        from: email.from,
        passwordSet: Boolean(email.password),
        passwordHint: tokenHint(email.password),
        allowedFrom: email.allowedFrom,
        folder: email.folder,
        pollSeconds: email.pollSeconds,
        notify: email.notify,
        running: running('email'),
        lastError: active?.channels?.find((channel) => channel.id === 'email')?.lastError ?? '',
      },
      whatsapp: {
        tokenSet: Boolean(wa.token),
        tokenHint: tokenHint(wa.token),
        phoneNumberId: wa.phoneNumberId,
        to: wa.to,
        notify: wa.notify,
        running: running('whatsapp'),
      },
    };
  }

  return { load, stop, status, readConfig, readEmailConfig, readWhatsAppConfig };
}
