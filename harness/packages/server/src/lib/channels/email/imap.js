// Cliente IMAP minimo (sin dependencias): lo justo para leer el correo nuevo de
// una carpeta y marcarlo como leido. Habla el protocolo por TCP/TLS con
// `node:net` y `node:tls`, igual que el resto del harness habla CDP o Edge TTS.
//
// No es un cliente IMAP completo a proposito: sin IDLE, sin buzon virtual, sin
// adjuntos. El canal consulta cada `pollSeconds`, como Telegram hace long polling.

import net from 'node:net';
import tls from 'node:tls';
import { once } from 'node:events';

const BOL = Buffer.from('\r\n');

/** Literal IMAP entre comillas, con escapes. */
function quote(value) {
  return `"${String(value ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/**
 * Parsea una respuesta completa del buffer (una linea, o una linea que termina
 * en `{n}` y sigue con n bytes de literal). Devuelve null si falta data.
 */
function parseOne(buf) {
  const idx = buf.indexOf(BOL);
  if (idx === -1) return null;
  const line = buf.subarray(0, idx).toString('utf8');
  const m = /\{(\d+)\}$/.exec(line);
  if (!m) return { line, literal: null, size: idx + 2 };
  const size = Number(m[1]);
  const start = idx + 2;
  if (buf.length < start + size) return null;
  const literal = buf.subarray(start, start + size);
  let pos = start + size;
  if (buf.subarray(pos, pos + 2).toString('latin1') === '\r\n') pos += 2;
  const restIdx = buf.indexOf(BOL, pos);
  if (restIdx === -1) return null;
  const rest = buf.subarray(pos, restIdx).toString('utf8');
  return { line: `${line.slice(0, m.index)}${rest}`, literal, size: restIdx + 2 };
}

export class ImapClient {
  constructor({ host, port = 993, secure = true, timeoutMs = 15000, tlsOptions = {} }) {
    this.host = host;
    this.port = port;
    this.secure = secure;
    this.timeoutMs = timeoutMs;
    this.tlsOptions = tlsOptions;
    this.tag = 0;
    this.buf = Buffer.alloc(0);
    this.queue = [];
    this.waiters = [];
    this.closed = false;
    this.failure = null;
  }

  #attach() {
    this.socket.on('data', (chunk) => this.#onData(chunk));
    this.socket.on('error', (error) => this.#fail(error));
    this.socket.on('close', () => {
      this.closed = true;
      this.#fail(this.failure ?? new Error('IMAP: conexion cerrada'));
    });
    this.socket.setTimeout(this.timeoutMs, () => this.socket.destroy(new Error('IMAP: timeout')));
  }

  #onData(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    for (;;) {
      const parsed = parseOne(this.buf);
      if (!parsed) break;
      this.buf = this.buf.subarray(parsed.size);
      const waiter = this.waiters.shift();
      if (waiter) waiter.resolve(parsed);
      else this.queue.push(parsed);
    }
  }

  #fail(error) {
    if (!this.failure) this.failure = error;
    while (this.waiters.length) this.waiters.shift().reject(error);
  }

  #next() {
    if (this.queue.length) return Promise.resolve(this.queue.shift());
    if (this.failure) return Promise.reject(this.failure);
    if (this.closed) return Promise.reject(new Error('IMAP: conexion cerrada'));
    return new Promise((resolve, reject) => this.waiters.push({ resolve, reject }));
  }

  async connect() {
    if (this.secure) {
      this.socket = tls.connect({ host: this.host, port: this.port, servername: this.host, ...this.tlsOptions });
      await once(this.socket, 'secureConnect');
    } else {
      this.socket = net.connect({ host: this.host, port: this.port });
      await once(this.socket, 'connect');
    }
    this.#attach();
    const greeting = await this.#next();
    if (!/^\* (OK|PREAUTH)/i.test(greeting.line)) throw new Error(`IMAP: saludo inesperado (${greeting.line.trim()})`);
  }

  /** STARTTLS: envuelve el socket actual en TLS y vuelve a enganchar los handlers. */
  async startTls() {
    await this.command('STARTTLS');
    const plain = this.socket;
    plain.removeAllListeners();
    this.buf = Buffer.alloc(0);
    this.socket = tls.connect({ socket: plain, servername: this.host, ...this.tlsOptions });
    await once(this.socket, 'secureConnect');
    this.#attach();
  }

  async command(cmd) {
    const tag = `A${String((this.tag += 1)).padStart(4, '0')}`;
    this.socket.write(`${tag} ${cmd}\r\n`);
    const parts = [];
    for (;;) {
      const response = await this.#next();
      if (response.line.startsWith(`${tag} `)) {
        const done = /^\S+ (OK|NO|BAD)\b/i.exec(response.line);
        if (!done || done[1].toUpperCase() !== 'OK') {
          const error = new Error(`IMAP: ${cmd.split(' ')[0]} rechazado (${response.line.trim()})`);
          error.status = done ? done[1].toUpperCase() : 'BAD';
          throw error;
        }
        return parts;
      }
      parts.push(response);
    }
  }

  async login(user, password) {
    await this.command(`LOGIN ${quote(user)} ${quote(password)}`);
  }

  async select(folder = 'INBOX') {
    const parts = await this.command(`SELECT ${quote(folder)}`);
    let exists = 0;
    for (const part of parts) {
      const m = /^\* (\d+) EXISTS/i.exec(part.line);
      if (m) exists = Number(m[1]);
    }
    return { exists };
  }

  async searchUnseen() {
    const parts = await this.command('UID SEARCH UNSEEN');
    const uids = [];
    for (const part of parts) {
      const m = /^\* SEARCH\b(.*)$/i.exec(part.line);
      if (!m) continue;
      for (const token of m[1].trim().split(/\s+/).filter(Boolean)) {
        const uid = Number(token);
        if (Number.isInteger(uid) && uid > 0) uids.push(uid);
      }
    }
    return uids;
  }

  /** Cuerpo crudo del mensaje (`BODY.PEEK[]` no lo marca como leido). */
  async fetchMessage(uid) {
    const parts = await this.command(`UID FETCH ${uid} (BODY.PEEK[])`);
    for (const part of parts) {
      if (part.literal) return part.literal.toString('utf8');
    }
    return '';
  }

  async markSeen(uid) {
    await this.command(`UID STORE ${uid} +FLAGS (\\Seen)`);
  }

  /** CAPABILITY en mayusculas, para decidir si conviene STARTTLS. */
  async capabilities() {
    try {
      const parts = await this.command('CAPABILITY');
      return parts.map((part) => part.line).join(' ').toUpperCase();
    } catch {
      return '';
    }
  }

  async supportsStartTls() {
    return / STARTTLS/.test(await this.capabilities());
  }

  async logout() {
    try {
      await this.command('LOGOUT');
    } catch {
      // el server puede cerrar antes de contestar el OK: no es un error del canal
    }
    this.close();
  }

  close() {
    this.closed = true;
    try {
      this.socket?.end();
      this.socket?.destroy();
    } catch {
      // socket ya cerrado
    }
  }
}

/**
 * Abre la sesion IMAP y ejecuta `fn(client)`. Cierra siempre: el canal consulta
 * cada tanto, no deja una conexion colgada entre consultas.
 */
export async function withImap(options, fn) {
  const client = new ImapClient(options);
  await client.connect();
  try {
    if (!options.secure && options.startTls !== false && (await client.supportsStartTls())) await client.startTls();
    if (options.user) await client.login(options.user, options.password);
    return await fn(client);
  } finally {
    await client.logout().catch(() => client.close());
  }
}
