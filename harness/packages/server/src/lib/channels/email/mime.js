// MIME minimo para el canal de correo: parsear un mensaje entrante (headers
// desplegados, multipart, base64 / quoted-printable, palabras RFC 2047 y
// charset) y armar uno saliente en texto plano UTF-8. Puro: sin red ni disco.

import { randomBytes } from 'node:crypto';

/** Corta headers y cuerpo por la primera linea en blanco. */
function splitHeadBody(raw) {
  const text = String(raw ?? '');
  const m = /\r?\n\r?\n/.exec(text);
  if (!m) return { head: text, body: '' };
  return { head: text.slice(0, m.index), body: text.slice(m.index + m[0].length) };
}

/** Buffer -> texto segun el charset declarado (cae a UTF-8). */
function decodeCharset(buf, charset) {
  const name = String(charset ?? 'utf-8')
    .toLowerCase()
    .replace(/^"|"$/g, '');
  if (/^(iso-8859-1|latin1|latin-1|windows-1252|cp1252|us-ascii|ascii)$/.test(name)) return buf.toString('latin1');
  return buf.toString('utf8');
}

/**
 * Decodifica las palabras codificadas de RFC 2047 (`=?utf-8?B?...?=`): es lo que
 * usan los clientes de correo para los asuntos y nombres con acentos.
 */
export function decodeEncodedWords(value) {
  const text = String(value ?? '');
  return text.replace(/=\?([^?]{1,40})\?([BbQq])\?([^?]*)\?=\s?/g, (all, charset, enc, payload) => {
    try {
      if (enc.toUpperCase() === 'B') return decodeCharset(Buffer.from(payload, 'base64'), charset);
      const qp = payload.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
      return decodeCharset(Buffer.from(qp, 'latin1'), charset);
    } catch {
      return all;
    }
  });
}

/** Headers del mensaje: claves en minuscula y las lineas plegadas unidas. */
export function parseHeaders(head) {
  const headers = {};
  let last = null;
  for (const rawLine of String(head ?? '').split(/\r?\n/)) {
    if (!rawLine) continue;
    if (/^[ \t]/.test(rawLine) && last) {
      headers[last] = `${headers[last]} ${rawLine.trim()}`;
      continue;
    }
    const idx = rawLine.indexOf(':');
    if (idx <= 0) continue;
    last = rawLine.slice(0, idx).trim().toLowerCase();
    headers[last] = rawLine.slice(idx + 1).trim();
  }
  return headers;
}

/** `text/plain; charset=UTF-8` -> `{ type, params }`. */
export function parseContentType(value) {
  const [type, ...rest] = String(value ?? 'text/plain').split(';');
  const params = {};
  for (const part of rest) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    params[part.slice(0, idx).trim().toLowerCase()] = part
      .slice(idx + 1)
      .trim()
      .replace(/^"|"$/g, '');
  }
  return { type: type.trim().toLowerCase() || 'text/plain', params };
}

export function decodeQuotedPrintable(text) {
  const value = String(text ?? '').replace(/=\r?\n/g, '');
  const bytes = [];
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === '=' && /^[0-9A-Fa-f]{2}$/.test(value.slice(i + 1, i + 3))) {
      bytes.push(parseInt(value.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(value.charCodeAt(i) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

function decodeTransfer(body, encoding) {
  const enc = String(encoding ?? '').trim().toLowerCase();
  const raw = String(body ?? '');
  if (enc === 'base64') return Buffer.from(raw.replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
  if (enc === 'quoted-printable') return decodeQuotedPrintable(raw);
  return Buffer.from(raw, 'utf8');
}

function stripHtml(html) {
  return String(html ?? '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n');
}

function splitParts(body, boundary) {
  const chunks = String(body ?? '').split(`--${boundary}`);
  const parts = [];
  for (const chunk of chunks.slice(1)) {
    if (chunk.startsWith('--')) break;
    parts.push(chunk.replace(/^\r?\n/, '').replace(/\r?\n$/, ''));
  }
  return parts;
}

function collectText(head, body, depth, out) {
  const headers = parseHeaders(head);
  const ct = parseContentType(headers['content-type'] ?? 'text/plain');
  const disposition = String(headers['content-disposition'] ?? '').toLowerCase();
  if (disposition.startsWith('attachment')) return;
  if (ct.type.startsWith('multipart/')) {
    if (depth > 4 || !ct.params.boundary) return;
    for (const part of splitParts(body, ct.params.boundary)) {
      const { head: partHead, body: partBody } = splitHeadBody(part);
      collectText(partHead, partBody, depth + 1, out);
    }
    return;
  }
  const text = decodeCharset(decodeTransfer(body, headers['content-transfer-encoding']), ct.params.charset);
  if (ct.type === 'text/html') out.push({ type: 'text/html', text: stripHtml(text) });
  else if (ct.type.startsWith('text/')) out.push({ type: ct.type, text });
}

/** Texto plano del mensaje: prefiere `text/plain`, cae a `text/html` pelado. */
export function extractText(raw) {
  const { head, body } = splitHeadBody(raw);
  const out = [];
  collectText(head, body, 0, out);
  const plain = out.find((part) => part.type === 'text/plain');
  if (plain) return plain.text.trim();
  const html = out.find((part) => part.type === 'text/html');
  if (html) return html.text.trim();
  return out
    .map((part) => part.text)
    .join('\n\n')
    .trim();
}

function splitAddresses(value) {
  const out = [];
  let current = '';
  let quoted = false;
  for (const ch of value) {
    if (ch === '"') quoted = !quoted;
    if (ch === ',' && !quoted) {
      out.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  out.push(current);
  return out.map((s) => s.trim()).filter(Boolean);
}

function parseAddress(value) {
  const text = decodeEncodedWords(String(value ?? '').trim());
  if (!text) return null;
  const m = /<([^>]+)>/.exec(text);
  const address = (m ? m[1] : text).trim().replace(/^mailto:/i, '').toLowerCase();
  if (!/^[^@\s]+@[^@\s]+$/.test(address)) return null;
  const name = m ? text.slice(0, m.index).trim().replace(/^"|"$/g, '') : '';
  return { name, address };
}

/** `Ana <ana@x.com>, b@y.com` -> `[{ name, address }]`. */
export function parseAddressList(value) {
  return splitAddresses(String(value ?? ''))
    .map(parseAddress)
    .filter(Boolean);
}

const cleanId = (value) => {
  const first = /<([^>]+)>/.exec(String(value ?? ''));
  return (first ? first[1] : String(value ?? '')).trim();
};

/**
 * Mensaje entrante normalizado. `references` son los ids de la cadena del hilo
 * (sin `< >`), que es lo que permite seguir una conversacion por correo.
 */
export function parseEmail(raw) {
  const { head } = splitHeadBody(raw);
  const headers = parseHeaders(head);
  const from = parseAddressList(headers.from ?? '')[0] ?? { name: '', address: '' };
  const refs = String(headers.references ?? '').match(/<[^>]+>/g) ?? [];
  return {
    subject: decodeEncodedWords(headers.subject ?? '').trim(),
    from,
    fromAddress: from.address,
    to: parseAddressList(headers.to ?? ''),
    messageId: cleanId(headers['message-id']),
    inReplyTo: cleanId(headers['in-reply-to']),
    references: refs.map(cleanId).filter(Boolean),
    date: headers.date ?? '',
    text: extractText(raw),
  };
}

/**
 * Saca la cita del mensaje anterior y la firma: lo que queda es lo que la
 * persona escribio ahora, que es lo que se le pasa al agente.
 */
export function stripQuoted(text) {
  const lines = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const out = [];
  for (const line of lines) {
    const trim = line.trim();
    if (/^--\s*$/.test(trim)) break;
    if (/^On .+ wrote:$/i.test(trim)) break;
    if (/^El .+ escribi[oó]:$/i.test(trim)) break;
    if (/^-{2,}\s*Original Message\s*-{2,}/i.test(trim)) break;
    if (/^\s*>/.test(line)) continue;
    out.push(line);
  }
  return out.join('\n').trim();
}

/** Cabecera con acentos -> una o varias palabras RFC 2047 (sin partir caracteres). */
function encodeWords(value, perWord = 42) {
  const text = String(value ?? '');
  if (/^[\x20-\x7e]*$/.test(text)) return text;
  const words = [];
  let current = '';
  for (const ch of text) {
    if (Buffer.byteLength(current + ch, 'utf8') > perWord) {
      words.push(`=?UTF-8?B?${Buffer.from(current, 'utf8').toString('base64')}?=`);
      current = ch;
    } else {
      current += ch;
    }
  }
  if (current) words.push(`=?UTF-8?B?${Buffer.from(current, 'utf8').toString('base64')}?=`);
  return words.join('\r\n ');
}

export function makeMessageId(fromAddress) {
  const domain = (String(fromAddress ?? '').split('@')[1] || 'tamnora.local').replace(/[^A-Za-z0-9.-]/g, '');
  return `${Date.now().toString(36)}.${randomBytes(6).toString('hex')}@${domain}`;
}

function wrapBase64(value) {
  const lines = [];
  for (let i = 0; i < value.length; i += 76) lines.push(value.slice(i, i + 76));
  return lines.join('\r\n');
}

/**
 * Arma un mensaje saliente (RFC 5322) en texto plano UTF-8. Devuelve el crudo
 * listo para el DATA del SMTP y el Message-ID para encadenar el hilo.
 */
export function buildEmail({ from, to, subject, text, inReplyTo = '', references = [], date = new Date(), messageId = '' }) {
  const id = messageId || makeMessageId(from);
  const recipients = (Array.isArray(to) ? to : [to]).filter(Boolean);
  const headers = [
    `From: ${encodeWords(from)}`,
    ...recipients.map((rcpt) => `To: ${encodeWords(rcpt)}`),
    `Subject: ${encodeWords(subject)}`,
    `Date: ${date.toUTCString()}`,
    `Message-ID: <${id}>`,
  ];
  if (inReplyTo) headers.push(`In-Reply-To: <${cleanId(inReplyTo)}>`);
  const refs = [...new Set([...references.map(cleanId), cleanId(inReplyTo)].filter(Boolean))];
  if (refs.length) headers.push(`References: ${refs.map((ref) => `<${ref}>`).join(' ')}`);
  headers.push('MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64');
  const body = wrapBase64(Buffer.from(String(text ?? ''), 'utf8').toString('base64'));
  return { raw: `${headers.join('\r\n')}\r\n\r\n${body}\r\n`, messageId: id };
}
