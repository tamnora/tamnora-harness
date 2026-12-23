// Canal de WhatsApp: avisos SALIENTES por la Cloud API oficial de Meta
// (`POST /{phoneNumberId}/messages`). Solo necesita token y numero: no abre
// tuneles ni puertos, asi que respeta la regla del proyecto (el acceso remoto
// es por Tailscale, sin exponer nada a Internet).
//
// Los mensajes ENTRANTES no se reciben: la Cloud API los entrega por un webhook
// HTTPS publico, y este harness no publica nada. Para conversar hace falta
// exponer ese webhook por fuera (ver docs/canales.md).

const API_VERSION = 'v21.0';
const API = 'https://graph.facebook.com';

// Los numeros se separan por coma o salto de linea: un telefono escrito con
// espacios o guiones ("+54 9 11 5555-0000") es UN destinatario, no cuatro.
function toList(raw) {
  if (Array.isArray(raw)) return raw.map((v) => String(v).trim()).filter(Boolean);
  return String(raw ?? '')
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Numero en formato E.164 sin `+` ni separadores (lo que espera la Cloud API). */
export function normalizeWhatsAppNumber(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits;
}

function oneLine(value, max = 200) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** Manda un texto por la Cloud API. Devuelve la respuesta de Meta. */
export async function sendWhatsAppText({ token, phoneNumberId, to, body, apiVersion = API_VERSION }) {
  if (!token) throw new Error('WhatsApp: falta el token.');
  if (!phoneNumberId) throw new Error('WhatsApp: falta el phoneNumberId.');
  const recipients = toList(to).map(normalizeWhatsAppNumber).filter(Boolean);
  if (!recipients.length) throw new Error('WhatsApp: falta el destinatario.');
  const results = [];
  for (const recipient of recipients) {
    const res = await fetch(`${API}/${apiVersion}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipient,
        type: 'text',
        text: { body: String(body ?? '').slice(0, 4000), preview_url: false },
      }),
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const error = new Error(data?.error?.message || `HTTP ${res.status}`);
      error.status = res.status;
      throw error;
    }
    results.push(data);
  }
  return results;
}

/** Valida token + phoneNumberId consultando el numero en la Cloud API. */
export async function getWhatsAppPhoneInfo({ token, phoneNumberId, apiVersion = API_VERSION }) {
  if (!token || !phoneNumberId) return { ok: false, error: 'Faltan el token o el phoneNumberId.' };
  try {
    const res = await fetch(`${API}/${apiVersion}/${phoneNumberId}?fields=display_phone_number,verified_name`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) return { ok: false, error: data?.error?.message || `HTTP ${res.status}` };
    return { ok: true, phone: data?.display_phone_number ?? null, name: data?.verified_name ?? null };
  } catch (error) {
    return { ok: false, error: error?.message ?? String(error) };
  }
}

/**
 * Arranca el canal de WhatsApp (solo avisos). Devuelve `{ id, stop, notify }` o
 * `null` si falta token, phoneNumberId o destinatarios.
 */
export function startWhatsAppChannel(ctx, { token = '', phoneNumberId = '', to = [], notify = {}, apiVersion = API_VERSION, log = () => {} } = {}) {
  const recipients = toList(to);
  if (!token || !phoneNumberId || !recipients.length) return null;
  const notifyConfig = {
    enabled: notify?.enabled !== false,
    done: notify?.done !== false,
    error: notify?.error !== false,
    permission: notify?.permission !== false,
    agent: notify?.agent !== false,
  };
  const send = (body) =>
    sendWhatsAppText({ token, phoneNumberId, to: recipients, body, apiVersion }).catch((error) =>
      log(`whatsapp: ${error?.message ?? error}`)
    );

  return {
    id: 'whatsapp',
    stop() {},
    notify(sessionId, event) {
      if (!notifyConfig.enabled) return;
      const session = ctx.store.getSession(sessionId);
      const cwd = session?.cwd || '';
      const project = cwd ? cwd.split(/[\\/]/).filter(Boolean).pop() ?? '' : '';
      const tag = project ? `[${project}] ` : '';
      if (event.type === 'done' && notifyConfig.done) {
        send(`${tag}✓ Sesión terminada.\n\n${String(event.data?.content ?? '').slice(0, 3000)}`);
      } else if (event.type === 'error' && notifyConfig.error) {
        send(`${tag}❌ Error en la sesión: ${event.data?.message ?? ''}`);
      } else if (event.type === 'agent_end' && notifyConfig.agent) {
        send(`${tag}🤖 Subagente ${event.data?.status ?? ''}: ${String(event.data?.content ?? '').slice(0, 1500)}`);
      } else if (event.type === 'permission' && notifyConfig.permission) {
        const args = event.data?.args ?? {};
        const detail = oneLine(args.command ?? args.path ?? '');
        send(
          `${tag}Permiso: el agente quiere usar "${event.data?.name ?? 'una tool'}"${detail ? ` (${detail})` : ''}.\nAprobalo desde la consola.`
        );
      }
    },
  };
}
