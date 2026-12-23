// Configuracion de los canales de mensajeria desde la consola. La config vive
// en app.json (casa); al guardar se recargan los canales en caliente.

import { readApp, writeApp } from '../lib/core.js';
import { getTelegramBotInfo } from '../lib/channels/telegram.js';
import { sanitizeNotify } from '../lib/channels/index.js';
import { ImapClient } from '../lib/channels/email/imap.js';
import { getWhatsAppPhoneInfo, normalizeWhatsAppNumber } from '../lib/channels/whatsapp.js';
import { readJson, sendJson } from '../lib/http.js';

function sanitizeAllowed(value) {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  return String(value ?? '')
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Telefonos de WhatsApp: separados por coma y guardados solo con digitos. */
function sanitizeNumbers(value) {
  const list = Array.isArray(value) ? value : String(value ?? '').split(/[,;\n]+/);
  return list.map(normalizeWhatsAppNumber).filter(Boolean);
}

const number = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

/** Prueba la configuracion de correo abriendo y cerrando una sesion IMAP. */
async function testEmail(imap, user, password) {
  if (!imap?.host || !user || !password) return { ok: false, error: 'Faltan el servidor IMAP, el usuario o la clave.' };
  const client = new ImapClient({ host: imap.host, port: imap.port || 993, secure: imap.secure !== false, timeoutMs: 12000 });
  try {
    await client.connect();
    await client.login(user, password);
    const { exists } = await client.select('INBOX');
    return { ok: true, exists };
  } catch (error) {
    return { ok: false, error: error?.message ?? String(error) };
  } finally {
    await client.logout().catch(() => client.close());
  }
}

export function registerChannels(route, ctx) {
  route('GET', '/api/channels', ({ res }) => {
    sendJson(res, 200, ctx.channels.status());
  });

  route('PUT', '/api/channels/telegram', async ({ req, res }) => {
    const body = await readJson(req);
    const app = readApp();
    const next = { ...(app.telegram ?? {}) };

    if ('token' in body) {
      const token = String(body.token ?? '').trim();
      // El cliente puede mandar la mascara (`••••1234`): no pisar el token real.
      if (!token.includes('•')) next.token = token;
    }
    if ('allowedChatIds' in body) next.allowedChatIds = sanitizeAllowed(body.allowedChatIds);
    if ('transcribeModel' in body) next.transcribeModel = String(body.transcribeModel ?? '').trim() || 'whisper-1';
    if ('transcribeProvider' in body) next.transcribeProvider = String(body.transcribeProvider ?? '').trim();
    if ('notify' in body) next.notify = sanitizeNotify(body.notify);

    app.telegram = next;
    writeApp(app);
    ctx.app = app;
    ctx.channels.load();
    sendJson(res, 200, ctx.channels.status());
  });

  route('POST', '/api/channels/telegram/test', async ({ req, res }) => {
    const body = await readJson(req).catch(() => ({}));
    let token = String(body.token ?? '').trim();
    if (!token || token.includes('•')) token = ctx.channels.readConfig().token ?? '';
    sendJson(res, 200, await getTelegramBotInfo(token));
  });

  route('PUT', '/api/channels/email', async ({ req, res }) => {
    const body = await readJson(req);
    const app = readApp();
    const next = { ...(app.email ?? {}) };
    const imap = { ...(next.imap ?? {}) };
    const smtp = { ...(next.smtp ?? {}) };

    if ('imapHost' in body) imap.host = String(body.imapHost ?? '').trim();
    if ('imapPort' in body) imap.port = number(body.imapPort, 993);
    if ('imapSecure' in body) imap.secure = body.imapSecure !== false;
    if ('smtpHost' in body) smtp.host = String(body.smtpHost ?? '').trim();
    if ('smtpPort' in body) smtp.port = number(body.smtpPort, 0);
    if ('smtpSecure' in body) smtp.secure = body.smtpSecure !== false;
    if ('user' in body) next.user = String(body.user ?? '').trim();
    if ('password' in body) {
      const password = String(body.password ?? '').trim();
      // Misma regla que el token de Telegram: la mascara no pisa la clave real.
      if (!password.includes('•')) next.password = password;
    }
    if ('from' in body) next.from = String(body.from ?? '').trim();
    if ('folder' in body) next.folder = String(body.folder ?? '').trim() || 'INBOX';
    if ('pollSeconds' in body) next.pollSeconds = number(body.pollSeconds, 30);
    if ('allowedFrom' in body) next.allowedFrom = sanitizeAllowed(body.allowedFrom);
    if ('notify' in body) next.notify = sanitizeNotify(body.notify);

    next.imap = imap;
    next.smtp = smtp;
    app.email = next;
    writeApp(app);
    ctx.app = app;
    ctx.channels.load();
    sendJson(res, 200, ctx.channels.status());
  });

  route('POST', '/api/channels/email/test', async ({ req, res }) => {
    const body = await readJson(req).catch(() => ({}));
    const stored = ctx.channels.readEmailConfig();
    const password = String(body.password ?? '').trim();
    const useStored = !password || password.includes('•');
    const imap = {
      host: String(body.imapHost ?? '').trim() || stored.imap?.host || '',
      port: number(body.imapPort, number(stored.imap?.port, 993)),
      secure: body.imapSecure === undefined ? stored.imap?.secure !== false : body.imapSecure !== false,
    };
    const user = String(body.user ?? '').trim() || stored.user || '';
    sendJson(res, 200, await testEmail(imap, user, useStored ? stored.password ?? '' : password));
  });

  route('PUT', '/api/channels/whatsapp', async ({ req, res }) => {
    const body = await readJson(req);
    const app = readApp();
    const next = { ...(app.whatsapp ?? {}) };

    if ('token' in body) {
      const token = String(body.token ?? '').trim();
      if (!token.includes('•')) next.token = token;
    }
    if ('phoneNumberId' in body) next.phoneNumberId = String(body.phoneNumberId ?? '').trim();
    if ('to' in body) next.to = sanitizeNumbers(body.to);
    if ('notify' in body) next.notify = sanitizeNotify(body.notify);

    app.whatsapp = next;
    writeApp(app);
    ctx.app = app;
    ctx.channels.load();
    sendJson(res, 200, ctx.channels.status());
  });

  route('POST', '/api/channels/whatsapp/test', async ({ req, res }) => {
    const body = await readJson(req).catch(() => ({}));
    const stored = ctx.channels.readWhatsAppConfig();
    const token = String(body.token ?? '').trim();
    const phoneNumberId = String(body.phoneNumberId ?? '').trim() || stored.phoneNumberId || '';
    sendJson(
      res,
      200,
      await getWhatsAppPhoneInfo({
        token: !token || token.includes('•') ? stored.token ?? '' : token,
        phoneNumberId,
      })
    );
  });
}
