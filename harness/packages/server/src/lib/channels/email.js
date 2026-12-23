// Canal de correo: consulta el buzon por IMAP cada `pollSeconds` (no necesita
// URL publica, igual que el long polling de Telegram), corre el turno del
// agente con lo que escribio el remitente autorizado y contesta por SMTP,
// encadenando el hilo con In-Reply-To / References.
//
// Los permisos `ask` se piden por correo y se responden con SI / NO: el turno
// espera en `ctx.approvals` mientras el loop sigue consultando el buzon (por eso
// `handleMail` no se espera dentro del tick).

import { resolveExistingDir } from '../workspace.js';
import { withImap } from './email/imap.js';
import { sendSmtpMail } from './email/smtp.js';
import { buildEmail, parseAddressList, parseEmail, stripQuoted } from './email/mime.js';
import { runTurn } from './email/run.js';
import { describePermission, projectTag } from './telegram/text.js';

const MAX_PER_POLL = 5;
const MAX_BYTES = 400 * 1024;
const MAX_BODY = 8000;
const SI = /^(s[ií]|si|s|yes|y|dale|ok|okey|permitir|permitido|allow|autorizar|adelante)$/i;
const NO = /^(no|n|denegar|denegado|deny|cancelar|stop|par[aá])$/i;

function parseList(raw) {
  if (Array.isArray(raw)) return raw.map((v) => String(v).trim().toLowerCase()).filter(Boolean);
  return String(raw ?? '')
    .split(/[,\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function projectLabel(session) {
  const cwd = session?.cwd || '';
  return cwd ? (cwd.split(/[\\/]/).filter(Boolean).pop() ?? 'sin carpeta') : 'sin carpeta';
}

/** Un proyecto esta habilitado si alguna pestana abierta de la consola lo usa. */
function projectIsOpen(ctx, session) {
  const ids = ctx.presence?.ids?.() ?? [];
  if (!ids.length) return false;
  const cwd = session?.cwd || '';
  return ids.some((id) => {
    const open = ctx.store.getSession(id);
    return open && (open.cwd || '') === cwd;
  });
}

/**
 * Arranca el canal de correo. Devuelve `{ id, stop, notify }` o `null` si falta
 * configuracion (servidor IMAP, usuario o clave).
 */
export function startEmailChannel(
  ctx,
  {
    imap = {},
    smtp = {},
    user = '',
    password = '',
    from = '',
    allowedFrom = [],
    folder = 'INBOX',
    pollSeconds = 30,
    notify = {},
    log = () => {},
  } = {}
) {
  if (!imap?.host || !user || !password) return null;

  const allowed = new Set(parseList(allowedFrom));
  const notifyConfig = {
    enabled: notify?.enabled === true,
    done: notify?.done !== false,
    error: notify?.error !== false,
    permission: notify?.permission !== false,
    agent: notify?.agent !== false,
  };
  const pollMs = Math.max(1, Number(pollSeconds) || 30) * 1000;
  const sender = parseAddressList(from || user)[0]?.address || user;

  const E = {
    ctx,
    log,
    running: true,
    controllers: new Map(),
    ownSessions: new Set(),
    lastError: '',
    sendMail,
  };

  const key = (prefix, value) => `email:${prefix}:${value}`;

  function forgetLink(addr, sessionId = null) {
    const store = ctx.store;
    store.deleteSetting(key('address', addr));
    const previous = sessionId ?? null;
    if (previous) store.deleteSetting(key('session', previous));
  }

  /** Vincula la direccion con la sesion (y la sesion con la direccion, para avisar). */
  function link(addr, sessionId, threadKey = '') {
    const store = ctx.store;
    const previo = store.getSetting(key('address', addr));
    if (previo && previo !== sessionId) store.deleteSetting(key('session', previo));
    store.setSetting(key('address', addr), sessionId);
    store.setSetting(key('session', sessionId), addr);
    if (threadKey) store.setSetting(key('thread', threadKey), sessionId);
  }

  function findSession(addr, threadKey) {
    const store = ctx.store;
    for (const id of [threadKey ? store.getSetting(key('thread', threadKey)) : null, store.getSetting(key('address', addr))]) {
      if (!id) continue;
      if (store.getSession(id)) return id;
      forgetLink(addr, id);
    }
    return null;
  }

  function ensureSession(addr, mail, threadKey) {
    const stored = ctx.store.getSetting('defaultCwd');
    let cwd = ctx.cwd;
    try {
      cwd = resolveExistingDir(stored || ctx.cwd);
    } catch {
      cwd = ctx.cwd;
    }
    const sessionId = ctx.store.createSession({
      title: mail.subject || `Correo ${addr}`,
      provider: ctx.effectiveProviderId(),
      model: ctx.effectiveModel(),
      cwd,
      meta: { emailAddress: addr },
    });
    link(addr, sessionId, threadKey);
    return sessionId;
  }

  async function sendMail(to, subject, text, opts = {}) {
    if (!smtp?.host) throw new Error('falta el servidor SMTP (smtp.host)');
    const message = buildEmail({
      from: from || user,
      to: [to],
      subject,
      text: String(text ?? '').slice(0, 60000),
      inReplyTo: opts.inReplyTo ?? '',
      references: opts.references ?? [],
    });
    await sendSmtpMail({
      host: smtp.host,
      port: smtp.port ?? (smtp.secure === false ? 587 : 465),
      secure: smtp.secure !== false,
      user,
      password,
      from: sender,
      to: [to],
      raw: message.raw,
    });
    return message.messageId;
  }

  function approvalVerdict(body) {
    const value = String(body ?? '').trim();
    if (value.length > 40) return null;
    if (SI.test(value)) return true;
    if (NO.test(value)) return false;
    return null;
  }

  /** Responde un permiso pendiente de la sesion con lo que llego por correo. */
  async function resolveApproval(addr, sessionId, allow, mail) {
    const pending = ctx.approvals?.list?.({ sessionId }) ?? [];
    if (!pending.length) return false;
    const decided = ctx.approvals.decide(pending[0].askId, allow);
    const subject = /^re:/i.test(mail.subject ?? '') ? mail.subject : `Re: ${mail.subject ?? 'tamnora'}`;
    await sendMail(
      addr,
      subject,
      decided
        ? `${allow ? 'Permiso concedido.' : 'Permiso denegado.'}`
        : 'Ese permiso ya no está vigente.',
      { inReplyTo: mail.messageId, references: mail.references }
    ).catch((error) => log(`email: ${error?.message ?? error}`));
    return true;
  }

  async function handleMail(mail) {
    const addr = mail.fromAddress;
    if (!allowed.has(addr)) {
      log(`email: remitente no autorizado (${addr || 'sin remitente'}); ignorado.`);
      return;
    }
    const body = stripQuoted(mail.text);
    if (!body) return;
    const threadKey = mail.references[0] || mail.inReplyTo || mail.messageId;
    const existing = findSession(addr, threadKey);
    const verdict = approvalVerdict(body);
    if (verdict !== null && existing && (await resolveApproval(addr, existing, verdict, mail))) return;
    const sessionId = existing ?? ensureSession(addr, mail, threadKey);
    if (existing) link(addr, sessionId, threadKey);
    if (ctx.runs?.isActive?.(sessionId)) {
      const subject = /^re:/i.test(mail.subject ?? '') ? mail.subject : `Re: ${mail.subject ?? 'tamnora'}`;
      await sendMail(addr, subject, 'Esta sesión ya tiene un turno en curso. Esperá a que termine y volvé a escribir.', {
        inReplyTo: mail.messageId,
        references: mail.references,
      }).catch((error) => log(`email: ${error?.message ?? error}`));
      return;
    }
    await runTurn(E, { sessionId, addr, mail, input: body });
  }

  /** Una consulta al buzon: baja los no leidos, los marca y despacha. */
  async function tick() {
    if (!E.running) return;
    await withImap({ host: imap.host, port: imap.port ?? 993, secure: imap.secure !== false, user, password, tlsOptions: imap.tlsOptions }, async (client) => {
      await client.select(folder);
      const uids = await client.searchUnseen();
      for (const uid of uids.slice(0, MAX_PER_POLL)) {
        if (!E.running) break;
        const raw = await client.fetchMessage(uid);
        await client.markSeen(uid).catch(() => null);
        if (!raw || raw.length > MAX_BYTES) continue;
        const mail = parseEmail(raw);
        // Sin await: el turno puede quedar esperando un permiso y el loop tiene
        // que seguir consultando para poder leer el SI / NO de la respuesta.
        handleMail(mail).catch((error) => log(`email: ${error?.message ?? error}`));
      }
    });
    E.lastError = '';
  }

  function loop() {
    if (!E.running) return;
    tick()
      .catch((error) => {
        E.lastError = String(error?.message ?? error);
        log(`email: ${E.lastError}`);
      })
      .finally(() => {
        if (!E.running) return;
        E.timer = setTimeout(loop, pollMs);
        E.timer.unref?.();
      });
  }

  loop();

  function notifyTargets(sessionId) {
    const explicit = ctx.store.getSetting(key('session', sessionId));
    if (explicit) return [explicit];
    if (!notifyConfig.enabled) return [];
    const session = ctx.store.getSession(sessionId);
    if (!session || !projectIsOpen(ctx, session)) return [];
    return [...allowed];
  }

  return {
    id: 'email',
    get lastError() {
      return E.lastError;
    },
    stop() {
      E.running = false;
      if (E.timer) clearTimeout(E.timer);
      for (const controller of E.controllers.values()) controller.abort();
      E.controllers.clear();
    },
    notify(sessionId, event) {
      if (E.ownSessions.has(sessionId)) return;
      const targets = notifyTargets(sessionId);
      if (!targets.length) return;
      const session = ctx.store.getSession(sessionId);
      const project = projectLabel(session);
      for (const addr of targets) link(addr, sessionId);
      const follow = '\n\nRespondé a este correo para seguir la sesión.';
      const send = (subject, text) => {
        for (const addr of targets) sendMail(addr, subject, text).catch((error) => log(`email: ${error?.message ?? error}`));
      };
      if (event.type === 'done' && notifyConfig.done) {
        const body = String(event.data?.content ?? '').slice(0, MAX_BODY);
        send(`[${project}] ✓ Sesión terminada`, `${projectTag(project)} ✓ Sesión terminada.${follow}\n\n${body}\n\n${projectTag(project)}`);
      } else if (event.type === 'error' && notifyConfig.error) {
        send(`[${project}] ❌ Error en la sesión`, `${projectTag(project)} ❌ ${event.data?.message ?? ''}${follow}`);
      } else if (event.type === 'agent_end' && notifyConfig.agent) {
        const body = String(event.data?.content ?? '').slice(0, 2000);
        send(`[${project}] 🤖 Subagente ${event.data?.status ?? ''}`, `${projectTag(project)} 🤖 ${body}${follow}`);
      } else if (event.type === 'permission' && notifyConfig.permission) {
        const { action, detail } = describePermission(event.data?.name ?? 'una tool', event.data?.args);
        const body = [
          `${projectTag(project)} El agente quiere ${action}.`,
          event.data?.askId ? `\nPedido: ${event.data.askId}` : '',
          detail ? `\n${detail}` : '',
          '\nRespondé SI para permitir o NO para denegar (el pedido vence en 5 minutos).',
        ]
          .filter(Boolean)
          .join('\n');
        send(`[${project}] permiso: ${action}`, body);
      }
    },
  };
}
