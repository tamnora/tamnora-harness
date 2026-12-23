// Cliente SMTP minimo (sin dependencias) para responder y avisar por correo:
// EHLO + STARTTLS opcional + AUTH LOGIN + un unico DATA. Nada de colas ni
// reintentos: el canal lo llama y, si falla, lo registra en el log.

import net from 'node:net';
import tls from 'node:tls';
import { once } from 'node:events';

/** Lector de respuestas SMTP: multilinea (`250-...` hasta `250 ...`). */
function createReader(socket) {
  let buf = '';
  const lines = [];
  const replies = [];
  const waiters = [];
  let failure = null;

  function takeReply() {
    for (let i = 0; i < lines.length; i += 1) {
      if (/^\d{3}(?: |$)/.test(lines[i])) {
        const chunk = lines.slice(0, i + 1);
        lines.splice(0, i + 1);
        return { code: Number(chunk[chunk.length - 1].slice(0, 3)), lines: chunk };
      }
    }
    return null;
  }

  function pump() {
    for (;;) {
      const reply = takeReply();
      if (!reply) break;
      const waiter = waiters.shift();
      if (waiter) waiter.resolve(reply);
      else replies.push(reply);
    }
    while (failure && waiters.length) waiters.shift().reject(failure);
  }

  socket.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    let idx;
    while ((idx = buf.indexOf('\r\n')) !== -1) {
      lines.push(buf.slice(0, idx));
      buf = buf.slice(idx + 2);
    }
    pump();
  });
  socket.on('error', (error) => {
    failure = error;
    pump();
  });
  socket.on('close', () => {
    if (!failure) failure = new Error('SMTP: conexion cerrada');
    pump();
  });

  return {
    next(timeoutMs = 20000) {
      if (replies.length) return Promise.resolve(replies.shift());
      if (failure) return Promise.reject(failure);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('SMTP: timeout')), timeoutMs);
        waiters.push({
          resolve: (reply) => {
            clearTimeout(timer);
            resolve(reply);
          },
          reject: (error) => {
            clearTimeout(timer);
            reject(error);
          },
        });
      });
    },
  };
}

/** El DATA de SMTP escapa con un punto extra las lineas que empiezan con punto. */
function dotStuff(raw) {
  return String(raw ?? '')
    .replace(/\r?\n/g, '\r\n')
    .replace(/(^|\r\n)\./g, '$1..');
}

async function connect({ host, port, secure, tlsOptions, timeoutMs }) {
  let socket;
  if (secure) {
    socket = tls.connect({ host, port, servername: host, ...tlsOptions });
    await once(socket, 'secureConnect');
  } else {
    socket = net.connect({ host, port });
    await once(socket, 'connect');
  }
  socket.setTimeout(timeoutMs ?? 20000, () => socket.destroy(new Error('SMTP: timeout')));
  return socket;
}

/**
 * Manda un mensaje ya armado (ver `buildEmail`). `from`/`to` son direcciones
 * peladas (el sobre); el contenido va en `raw`.
 */
export async function sendSmtpMail({
  host,
  port = 465,
  secure = true,
  user = '',
  password = '',
  from,
  to,
  raw,
  timeoutMs = 20000,
  tlsOptions = {},
}) {
  if (!host) throw new Error('SMTP: falta el servidor (host).');
  let socket = await connect({ host, port, secure, tlsOptions, timeoutMs });
  let reader = createReader(socket);

  const expect = async (codes, step) => {
    const reply = await reader.next(timeoutMs);
    if (!codes.includes(reply.code)) throw new Error(`SMTP: ${step} rechazado (${reply.lines.join(' ')})`);
    return reply;
  };
  const send = (line) => socket.write(`${line}\r\n`);

  try {
    await expect([220], 'saludo');
    const domain = String(from ?? '').split('@')[1] || 'localhost';
    send(`EHLO ${domain}`);
    const reply = await expect([250], 'EHLO');
    if (!secure && /STARTTLS/i.test(reply.lines.join(' '))) {
      send('STARTTLS');
      await expect([220], 'STARTTLS');
      const plain = socket;
      plain.removeAllListeners();
      socket = tls.connect({ socket: plain, servername: host, ...tlsOptions });
      await once(socket, 'secureConnect');
      socket.setTimeout(timeoutMs, () => socket.destroy(new Error('SMTP: timeout')));
      reader = createReader(socket);
      send(`EHLO ${domain}`);
      await expect([250], 'EHLO');
    }
    if (user && password) {
      send('AUTH LOGIN');
      await expect([334], 'AUTH LOGIN');
      send(Buffer.from(String(user), 'utf8').toString('base64'));
      await expect([334], 'usuario');
      send(Buffer.from(String(password), 'utf8').toString('base64'));
      await expect([235], 'clave');
    }
    send(`MAIL FROM:<${from}>`);
    await expect([250], 'MAIL FROM');
    for (const rcpt of Array.isArray(to) ? to : [to]) {
      send(`RCPT TO:<${rcpt}>`);
      await expect([250, 251], 'RCPT TO');
    }
    send('DATA');
    await expect([354], 'DATA');
    send(`${dotStuff(raw)}\r\n.`);
    await expect([250], 'DATA');
    send('QUIT');
    await reader.next(timeoutMs).catch(() => null);
  } finally {
    try {
      socket.end();
      socket.destroy();
    } catch {
      // socket ya cerrado
    }
  }
}
