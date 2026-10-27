// Cliente crudo del API de Telegram. Nada de logica del canal aca: solo la
// llamada HTTP, con sus variantes (json y multipart) y el manejo de errores.

const API = 'https://api.telegram.org';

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

/** Variante multipart de `tg` (sendVoice/sendAudio llevan el archivo adjunto). */
async function tgForm(token, method, form) {
  const res = await fetch(`${API}/bot${token}/${method}`, { method: 'POST', body: form });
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

/** Valida un token consultando `getMe`. Devuelve `{ ok, username, name }` o `{ ok:false, error }`. */
export async function getTelegramBotInfo(token) {
  if (!token) return { ok: false, error: 'Falta el token.' };
  try {
    const result = await tg(token, 'getMe', {});
    return { ok: true, username: result?.username ?? null, name: result?.first_name ?? null };
  } catch (error) {
    return { ok: false, error: error?.message ?? String(error) };
  }
}

/** Telegram corta los mensajes largos: se parten y se mandan de a trozos. */
function splitMessage(text, max = 3900) {
  const value = String(text ?? '').trim() || '(sin texto)';
  const parts = [];
  for (let i = 0; i < value.length; i += max) parts.push(value.slice(i, i + max));
  return parts;
}

/** Manda `text` a un chat (partido si hace falta) y devuelve el primer mensaje. */
async function send(T, chatId, text, extra = {}) {
  let first = null;
  for (const chunk of splitMessage(text)) {
    const result = await tg(T.token, 'sendMessage', {
      chat_id: chatId,
      text: chunk,
      disable_web_page_preview: true,
      ...extra,
    });
    if (!first) first = result;
  }
  return first;
}

/** Edita un mensaje ya enviado (el resto del texto sale como mensajes nuevos). */
async function edit(T, chatId, messageId, text) {
  const parts = splitMessage(text);
  await tg(T.token, 'editMessageText', {
    chat_id: chatId,
    message_id: messageId,
    text: parts[0],
    disable_web_page_preview: true,
  }).catch(() => null);
  for (let i = 1; i < parts.length; i++) {
    await tg(T.token, 'sendMessage', {
      chat_id: chatId,
      text: parts[i],
      disable_web_page_preview: true,
    }).catch(() => null);
  }
}

export { API, downloadFile, edit, send, splitMessage, tg, tgForm };
