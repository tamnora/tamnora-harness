// Canal de correo: se prueba de punta a punta con un servidor IMAP y uno SMTP
// de mentira en localhost, asi que se ejercitan de verdad los clientes del
// protocolo (`email/imap.js`, `email/smtp.js`) y el parseo MIME.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Store } from '../../core/src/index.js';
import { createApprovalBroker } from '../src/lib/approvals.js';
import { startEmailChannel } from '../src/lib/channels/email.js';
import {
  buildEmail,
  parseAddressList,
  parseEmail,
  decodeEncodedWords,
  decodeQuotedPrintable,
  stripQuoted,
} from '../src/lib/channels/email/mime.js';

const USER = 'bot@ejemplo.com';
const PASSWORD = 'secreto';
const JEFE = 'jefe@ejemplo.com';

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server.address().port;
}

/** IMAP de mentira: LOGIN, SELECT, UID SEARCH UNSEEN, FETCH y STORE. */
function createFakeImap() {
  const state = { unseen: new Map(), seen: new Set(), logins: 0 };
  const server = net.createServer((socket) => {
    socket.write('* OK fake IMAP ready\r\n');
    let buf = '';
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\r\n')) !== -1) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        handle(socket, line);
      }
    });
  });

  function handle(socket, line) {
    const parts = line.split(' ');
    const tag = parts[0];
    const cmd = String(parts[1] ?? '').toUpperCase();
    if (cmd === 'LOGIN') {
      const ok = line.includes(`"${USER}"`) && line.includes(`"${PASSWORD}"`);
      if (ok) state.logins += 1;
      socket.write(ok ? `${tag} OK LOGIN completed\r\n` : `${tag} NO LOGIN failed\r\n`);
      return;
    }
    if (cmd === 'CAPABILITY') {
      socket.write(`* CAPABILITY IMAP4rev1 AUTH=PLAIN\r\n${tag} OK CAPABILITY completed\r\n`);
      return;
    }
    if (cmd === 'SELECT') {
      socket.write(`* ${state.unseen.size + state.seen.size} EXISTS\r\n${tag} OK SELECT completed\r\n`);
      return;
    }
    if (cmd === 'UID' && String(parts[2] ?? '').toUpperCase() === 'SEARCH') {
      const uids = [...state.unseen.keys()].sort((a, b) => a - b);
      socket.write(`* SEARCH${uids.length ? ` ${uids.join(' ')}` : ''}\r\n${tag} OK SEARCH completed\r\n`);
      return;
    }
    if (cmd === 'UID' && String(parts[2] ?? '').toUpperCase() === 'FETCH') {
      const uid = Number(parts[3]);
      const raw = state.unseen.get(uid) ?? '';
      const bytes = Buffer.byteLength(raw, 'utf8');
      socket.write(`* ${uid} FETCH (BODY[] {${bytes}}\r\n${raw})\r\n${tag} OK FETCH completed\r\n`);
      return;
    }
    if (cmd === 'UID' && String(parts[2] ?? '').toUpperCase() === 'STORE') {
      const uid = Number(parts[3]);
      state.unseen.delete(uid);
      state.seen.add(uid);
      socket.write(`${tag} OK STORE completed\r\n`);
      return;
    }
    if (cmd === 'LOGOUT') {
      socket.write(`* BYE\r\n${tag} OK LOGOUT completed\r\n`);
      socket.end();
      return;
    }
    socket.write(`${tag} BAD unknown\r\n`);
  }

  return { server, state };
}

/** SMTP de mentira: EHLO + AUTH LOGIN + un DATA; guarda lo recibido. */
function createFakeSmtp() {
  const received = [];
  const server = net.createServer((socket) => {
    socket.write('220 fake ESMTP\r\n');
    let buf = '';
    let inData = false;
    let data = '';
    let authStep = 0;
    let from = '';
    let rcpt = [];

    const handle = (line) => {
      const upper = line.toUpperCase();
      if (authStep === 1) {
        authStep = 2;
        socket.write('334 UGFzc3dvcmQ6\r\n');
        return;
      }
      if (authStep === 2) {
        authStep = 0;
        socket.write('235 2.7.0 ok\r\n');
        return;
      }
      if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
        socket.write('250-fake\r\n250 AUTH LOGIN\r\n');
        return;
      }
      if (upper.startsWith('AUTH LOGIN')) {
        authStep = 1;
        socket.write('334 VXNlcm5hbWU6\r\n');
        return;
      }
      if (upper.startsWith('MAIL FROM:')) {
        from = line.slice(10).trim().replace(/[<>]/g, '');
        socket.write('250 ok\r\n');
        return;
      }
      if (upper.startsWith('RCPT TO:')) {
        rcpt.push(line.slice(8).trim().replace(/[<>]/g, ''));
        socket.write('250 ok\r\n');
        return;
      }
      if (upper === 'DATA') {
        inData = true;
        data = '';
        socket.write('354 go\r\n');
        return;
      }
      if (upper === 'QUIT') {
        socket.write('221 bye\r\n');
        socket.end();
        return;
      }
      socket.write('250 ok\r\n');
    };

    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      for (;;) {
        if (inData) {
          const end = buf.indexOf('\r\n.\r\n');
          if (end === -1) return;
          data += buf.slice(0, end);
          buf = buf.slice(end + 5);
          inData = false;
          received.push({ from, rcpt: [...rcpt], raw: data });
          data = '';
          rcpt = [];
          socket.write('250 2.0.0 queued\r\n');
          continue;
        }
        const idx = buf.indexOf('\r\n');
        if (idx === -1) return;
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        handle(line);
      }
    });
  });
  return { server, received };
}

function incoming({ from = JEFE, subject = 'Consulta de oficina', messageId = 'entrante-1@ejemplo.com', text = 'hola, ¿cómo va?' } = {}) {
  const body = Buffer.from(text, 'utf8')
    .toString('base64')
    .replace(/(.{76})/g, '$1\r\n');
  return [
    `From: Jefe <${from}>`,
    `To: ${USER}`,
    `Subject: =?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`,
    `Message-ID: <${messageId}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    body,
  ].join('\r\n');
}

function makeCtx(cwd) {
  const store = new Store(':memory:');
  const provider = {
    id: 'fake',
    async streamChat(_config, { onEvent }) {
      onEvent?.({ type: 'text', delta: 'listo', full: 'listo' });
      return { content: 'listo', reasoning: '', toolCalls: [] };
    },
  };
  return {
    cwd,
    config: { maxRounds: 2, permissions: {}, email: {} },
    app: {},
    store,
    approvals: createApprovalBroker({ timeoutMs: 4000 }),
    effectiveProviderId: () => 'fake',
    effectiveModel: () => 'm',
    effectiveMode: () => 'agent',
    effectiveMcpMode: () => 'auto',
    effectiveMcpPinned: () => [],
    providerSettings: () => ({ baseUrl: 'http://127.0.0.1:1', apiKey: '' }),
    apiKeyFor: () => '',
    customProviderDefs: () => [],
    resolveProvider: () => ({ provider, config: {} }),
    getMcp: async () => null,
    systemPromptFor: async () => 'sys',
    agentTools: { definitions: [], handles: () => false, execute: async () => '' },
  };
}

async function waitFor(fn, timeout = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await fn()) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
}

async function setup(cwd, extra = {}) {
  const imap = createFakeImap();
  const smtp = createFakeSmtp();
  const imapPort = await listen(imap.server);
  const smtpPort = await listen(smtp.server);
  const ctx = makeCtx(cwd);
  const channel = startEmailChannel(ctx, {
    imap: { host: '127.0.0.1', port: imapPort, secure: false },
    smtp: { host: '127.0.0.1', port: smtpPort, secure: false },
    user: USER,
    password: PASSWORD,
    from: `Tamnora <${USER}>`,
    allowedFrom: [JEFE],
    pollSeconds: 1,
    log: () => {},
    ...extra,
  });
  const close = () => {
    channel?.stop();
    imap.server.close();
    smtp.server.close();
    ctx.store.close();
  };
  return { ctx, channel, imap, smtp, close };
}

test('el correo entrante corre el turno y contesta por SMTP siguiendo el hilo', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-mail-'));
  const { ctx, channel, imap, smtp, close } = await setup(cwd);
  try {
    assert.ok(channel, 'el canal tiene que arrancar con la configuracion completa');
    imap.state.unseen.set(1, incoming());
    assert.ok(await waitFor(() => smtp.received.length > 0), 'no llego la respuesta por SMTP');

    const reply = smtp.received[0];
    assert.equal(reply.from, USER);
    assert.deepEqual(reply.rcpt, [JEFE]);
    const mail = parseEmail(reply.raw);
    assert.match(mail.subject, /^Re: Consulta de oficina$/);
    assert.match(mail.text, /listo/);
    assert.match(mail.text, /✓ terminado/);
    assert.equal(mail.inReplyTo, 'entrante-1@ejemplo.com');
    assert.deepEqual(mail.references, ['entrante-1@ejemplo.com']);

    // El hilo y la direccion quedaron vinculados a una sesion nueva.
    const sessionId = ctx.store.getSetting(`email:address:${JEFE}`);
    assert.ok(sessionId, 'la direccion tiene que quedar vinculada a la sesion');
    assert.equal(ctx.store.getSetting(`email:thread:entrante-1@ejemplo.com`), sessionId);
    assert.equal(ctx.store.getSession(sessionId).title, 'Consulta de oficina');
    // El mensaje quedo marcado como leido: no se vuelve a procesar.
    assert.ok(imap.state.seen.has(1));
    assert.equal(imap.state.unseen.size, 0);
    assert.ok(ctx.store.getMessages(sessionId).some((m) => m.role === 'user' && /cómo va/.test(m.content)));
  } finally {
    close();
  }
});

test('un remitente no autorizado se ignora (no corre ni contesta)', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-mail-'));
  const { ctx, imap, smtp, close } = await setup(cwd);
  try {
    imap.state.unseen.set(7, incoming({ from: 'intruso@otro.com', messageId: 'x@otro.com' }));
    assert.ok(await waitFor(() => imap.state.seen.has(7)), 'el mensaje tiene que quedar consumido');
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(smtp.received.length, 0);
    assert.equal(ctx.store.getSetting(`email:address:intruso@otro.com`), null);
  } finally {
    close();
  }
});

test('un permiso pendiente se resuelve respondiendo SI por correo', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-mail-'));
  const { ctx, imap, smtp, close } = await setup(cwd);
  try {
    const sessionId = ctx.store.createSession({ title: 'con permiso', provider: 'fake', model: 'm', cwd });
    ctx.store.setSetting(`email:address:${JEFE}`, sessionId);
    const pedido = ctx.approvals.ask('ask-1', { sessionId, name: 'bash', args: { command: 'pnpm test' } });
    imap.state.unseen.set(3, incoming({ subject: 'Permiso', messageId: 'permiso-1@ejemplo.com', text: 'SI' }));
    assert.equal(await pedido, true, 'el SI por correo tiene que aprobar el permiso');
    assert.ok(await waitFor(() => smtp.received.length > 0), 'tiene que confirmar por correo');
    assert.match(parseEmail(smtp.received[0].raw).text, /Permiso concedido/);
  } finally {
    close();
  }
});

test('el SI se descarta si no hay ningun permiso esperando', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-mail-'));
  const { ctx, imap, smtp, close } = await setup(cwd);
  try {
    const sessionId = ctx.store.createSession({ title: 'sin permiso', provider: 'fake', model: 'm', cwd });
    ctx.store.setSetting(`email:address:${JEFE}`, sessionId);
    imap.state.unseen.set(4, incoming({ messageId: 'si-1@ejemplo.com', text: 'si' }));
    assert.ok(await waitFor(() => smtp.received.length > 0), 'tiene que contestar el turno');
    // Sin permiso pendiente, "si" es un mensaje normal: corre el turno.
    assert.match(parseEmail(smtp.received[0].raw).text, /listo/);
    assert.equal(ctx.approvals.pending, 0);
  } finally {
    close();
  }
});

test('sin servidor IMAP el canal no arranca', () => {
  const ctx = makeCtx('x');
  const channel = startEmailChannel(ctx, { user: USER, password: PASSWORD });
  assert.equal(channel, null);
  ctx.store.close();
});

test('parsea multipart/alternative, base64, quoted-printable y RFC 2047', () => {
  const raw = [
    'From: =?UTF-8?Q?Jos=C3=A9_P=C3=A9rez?= <jose@ejemplo.com>',
    'To: bot@ejemplo.com, "Otra, Persona" <otra@ejemplo.com>',
    'Subject: =?UTF-8?B?QWNlbnRvcyBlbiBsYSBvZmljaW5h?=',
    'Message-ID: <abc@ejemplo.com>',
    'In-Reply-To: <previo@ejemplo.com>',
    'References: <raiz@ejemplo.com> <previo@ejemplo.com>',
    'Content-Type: multipart/alternative; boundary="b1"',
    '',
    '--b1',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'Presupuesto listo=2C falta=20aprobar.',
    '',
    '--b1',
    'Content-Type: text/html; charset=UTF-8',
    '',
    '<p>Presupuesto <b>listo</b></p>',
    '--b1--',
  ].join('\r\n');
  const mail = parseEmail(raw);
  assert.equal(mail.subject, 'Acentos en la oficina');
  assert.deepEqual(mail.from, { name: 'José Pérez', address: 'jose@ejemplo.com' });
  assert.equal(mail.to.length, 2);
  assert.equal(mail.to[1].address, 'otra@ejemplo.com');
  assert.equal(mail.text, 'Presupuesto listo, falta aprobar.');
  assert.equal(mail.messageId, 'abc@ejemplo.com');
  assert.equal(mail.inReplyTo, 'previo@ejemplo.com');
  assert.deepEqual(mail.references, ['raiz@ejemplo.com', 'previo@ejemplo.com']);

  assert.equal(decodeEncodedWords('=?utf-8?B?bm9tYnJl?='), 'nombre');
  assert.equal(decodeQuotedPrintable('a=3Db').toString('utf8'), 'a=b');
  assert.deepEqual(parseAddressList('"Perez, Ana" <ana@x.com>'), [{ name: 'Perez, Ana', address: 'ana@x.com' }]);
});

test('cae al HTML pelado cuando el correo no trae text/plain', () => {
  const raw = [
    'From: jefe@ejemplo.com',
    'Subject: solo html',
    'Content-Type: text/html; charset=UTF-8',
    '',
    '<div><p>Hola</p><p>Gracias</p></div>',
  ].join('\r\n');
  assert.equal(parseEmail(raw).text, 'Hola\nGracias');
});

test('stripQuoted saca la cita, la firma y el encabezado de respuesta', () => {
  const body = ['Dale, aprobalo.', '', 'El mar 1 ene, Jefe escribió:', '> texto viejo', '', '-- ', 'Firma'].join('\n');
  assert.equal(stripQuoted(body), 'Dale, aprobalo.');
  assert.equal(stripQuoted('Primero\n\nOn Mon, Jan 1 Jefe wrote:\n> cita'), 'Primero');
  assert.equal(stripQuoted('> solo cita'), '');
});

test('buildEmail arma el mensaje con acentos sin partir caracteres', () => {
  const built = buildEmail({
    from: 'Tamnora <bot@ejemplo.com>',
    to: ['jefe@ejemplo.com'],
    subject: 'Informe de la reunión del miércoles sobre presupuestos y gastos operativos',
    text: 'cuerpo con acentuación',
    inReplyTo: 'entrante-1@ejemplo.com',
    references: ['raiz@ejemplo.com'],
  });
  const mail = parseEmail(built.raw);
  assert.match(mail.subject, /Informe de la reunión/);
  assert.equal(mail.text, 'cuerpo con acentuación');
  assert.equal(mail.inReplyTo, 'entrante-1@ejemplo.com');
  assert.deepEqual(mail.references, ['raiz@ejemplo.com', 'entrante-1@ejemplo.com']);
  assert.match(built.messageId, /@ejemplo\.com$/);
  // Las lineas del mensaje respetan el limite de RFC 5322 (sin base64 gigante).
  assert.ok(built.raw.split('\r\n').every((line) => line.length <= 998));
});
