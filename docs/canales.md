# Canales de mensajeria

> Movido de `AGENTS.md`. Telegram: permisos con botones, vinculos de sesion, proyecto por chat, avisos y formato. Correo (IMAP/SMTP) y WhatsApp (solo avisos).

## Correo (IMAP/SMTP)

Canal completo, **sin dependencias y sin URL publica**: consulta el buzon por IMAP
cada `pollSeconds` (default 30) y contesta por SMTP, igual que Telegram hace long
polling. Clientes propios en `lib/channels/email/`:
`imap.js` (LOGIN, CAPABILITY, SELECT, UID SEARCH UNSEEN, UID FETCH BODY.PEEK[],
UID STORE +FLAGS \Seen, STARTTLS si el servidor lo ofrece), `smtp.js` (EHLO,
STARTTLS, AUTH LOGIN, MAIL/RCPT/DATA, dot-stuffing) y `mime.js` (puro: headers
plegados, multipart, base64/quoted-printable, RFC 2047, charset, citas).

- **Config** (`app.json` -> `email`): `imap: { host, port, secure }`,
  `smtp: { host, port, secure }`, `user`, `password`, `from`, `allowedFrom[]`,
  `folder` (default `INBOX`), `pollSeconds`, `notify`.
  Defaults de puerto: IMAP 993 y SMTP 465 con TLS directo; con `secure: false`
  se usa STARTTLS (si el servidor lo anuncia). La clave **nunca** se devuelve en
  claro (`passwordHint`, como el token de Telegram) y entra en `secretExtra` para
  que no aparezca en logs ni en tool-results.
- **Remitentes autorizados** (`allowedFrom`): es una lista blanca. Un correo de
  otra direccion se **ignora** en silencio (se marca leido y se registra en el
  log): no se contesta ni se corre nada. Vacia = nadie autorizado.
- **Hilo -> sesion**: la clave del hilo es `References[0]` / `In-Reply-To` /
  `Message-ID` del mensaje (`email:thread:<id>`), con la direccion como respaldo
  (`email:address:<dir>`). Un correo nuevo crea la sesion en la carpeta
  `defaultCwd` (o el cwd del server); los siguientes siguen esa misma sesion y el
  agente recibe solo lo que la persona escribio (se recorta la cita y la firma).
- **Respuesta**: sale por SMTP con `Re: <asunto>` y `In-Reply-To`/`References`,
  asi queda en el mismo hilo del cliente de correo. El cuerpo lleva el nombre del
  proyecto y la linea de cierre del turno (`completionFooter`).
- **Permisos** (`ask`): no hay botones, asi que se piden por correo y se
  responden con **SI** o **NO** (una sola palabra en el cuerpo; vence a los 5
  minutos, que es el `approvalTimeoutMs`). El turno espera en `ctx.approvals`
  mientras el loop sigue consultando el buzon: por eso `handleMail` no se espera
  dentro del tick (si se esperara, el SI/NO nunca se leeria).
- **Avisos**: `notify` (`enabled` + `done`/`error`/`permission`/`agent`) avisa de
  los proyectos abiertos en la consola, con el nombre del proyecto en el asunto;
  responder ese correo continua la sesion que lo origino.
- **Limites**: hasta 5 mensajes por consulta, se descartan los de mas de 400 KB
  (no se bajan adjuntos: solo el texto) y el cuerpo se recorta a 8000 chars.
- **Prueba**: `POST /api/channels/email/test` abre una sesion IMAP y devuelve
  cuantos mensajes tiene la carpeta (o el error real). En Ajustes -> **Correo**.

## WhatsApp (solo avisos)

`lib/channels/whatsapp.js` manda los avisos por la **Cloud API oficial de Meta**
(`POST https://graph.facebook.com/v21.0/<phoneNumberId>/messages`). Necesita
`token`, `phoneNumberId` y `to[]` (numeros en digitos, con codigo de pais) y el
interruptor `notify`, y no abre puertos ni tuneles: es una llamada HTTPS saliente
como la de Telegram.

- **Los mensajes entrantes no se reciben**: Meta los entrega por un **webhook
  HTTPS publico**, y el acceso remoto de este harness es solo por Tailscale (ver
  `docs/procs-y-preview.md` y `SECURITY.md`: no hay tuneles publicos). Si se
  quiere conversar por WhatsApp, hay que exponer un webhook por fuera; el camino
  soportado hoy es Telegram o correo.
- Los avisos llevan el nombre del proyecto adelante y el texto recortado; el
  permiso pide aprobarlo desde la consola (no se aprueba por WhatsApp).
- `POST /api/channels/whatsapp/test` valida token + phone number id consultando
  el numero. En Ajustes -> **WhatsApp**.

## Interfaz comun

`start<Canal>Channel(ctx, cfg)` devuelve `{ id, stop, notify }` o `null` si falta
configuracion; el manager (`lib/channels/index.js`) los arranca, los recarga en
caliente (`ctx.channels.load()`) y reparte los avisos de `runs.subscribeAll` entre
todos. `GET /api/channels` devuelve el estado de los tres (`telegram`, `email`,
`whatsapp`), y sumar otro proveedor es implementar la misma interfaz.

---

## Telegram (detalle)


`server/src/lib/channels/` abstrae los canales (`stop`, `notify`); **Telegram**
(`channels/telegram.js`, long polling) es el que conversa. Soporta texto, imágenes
(entrantes y salientes: manda la captura del tool `screenshot` con `sendPhoto`) y
notas de voz (transcripción vía `lib/transcribe.js` -> `POST {baseUrl}/audio/transcriptions`,
modelo `telegram.transcribeModel`, default `whisper-1`). Las aprobaciones `ask` se piden
con **botones inline** y se resuelven contra `ctx.approvals`.

- **Permisos**: el mensaje explica en una frase qué va a hacer el agente
  (`describePermission` en `channels/telegram.js`, p. ej. "ejecutar un comando" con el
  comando, o "escribir el archivo X" con el tamaño) en vez de volcar el JSON. Botones
  `Permitir` / **`Permitir todo`** (`perm:<askId>:all`, activa `ctx.setAutoApprove` de
  la sesión, compartido con la consola) / `Denegar`. Un botón de un permiso que ya
  **expiró o se resolvió** no puede contestar "Permitido": `approvals.decide` devuelve
  `false` y el toast dice "Ese permiso ya no está vigente" (tampoco activa el
  auto-approve). El broker resuelve a `deny` a los 5 minutos.
- **Un turno por sesion, tambien con Telegram**: `run()` de
  `channels/telegram/run.js` consulta `ctx.runs.isActive(sessionId)` y, ademas,
  **registra su turno** con `runs.start()` (y lo cierra con `runs.finish()` en el
  `finally`). Sin eso la consola y Telegram escribian el historial de la misma
  sesion a la vez; y como el registro es lo que mira `/api/chat`, desde la web
  tampoco se puede arrancar un turno encima del de Telegram.
- **Vinculos de sesion**: `telegram:chat:<id>` → sesion activa y
  `telegram:session:<id>` → chat. El vinculo se mueve solo con los eventos que se
  **entregan** (`done`/`error`/`agent_end`/`permission`, set `VINCULA`), no con cada
  parcial de texto: antes el chat saltaba de sesion segun cual emitiera ultimo y
  responder terminaba en otra conversacion. Al revincular se borra el inverso de la
  sesion anterior (`link()`), `activeSessionId` limpia un vinculo a una sesion
  borrada (`forgetLink`) y al arrancar el canal se purgan los de sesiones que ya no
  existen (`pruneLinks`). Los viejos se acumulaban (11 apuntando al mismo chat).

- **Proyecto por chat**: al iniciar (o con `/proyecto`, `/proyectos`, `/new`) el bot
  pregunta en qué proyecto trabajar y lista las subcarpetas de la **raíz**
  (la *Carpeta predeterminada para nuevas sesiones*, setting `defaultCwd` del server).
  El mensaje que originó la pregunta queda pendiente y se corre al elegir.
- **`/resumen`** devuelve un resumen en texto de la conversación y **`/audioresumen`**
  lo manda además como nota de voz.
- **Avisos**: la pestaña Telegram de la consola habilita `notify`
  (`app.json` -> `telegram.notify`: `enabled` + `done`/`error`/`permission`/`agent`).
  Un run de otra interfaz (la consola) dispara `notify` con el **nombre del proyecto**
  adelante cuando su proyecto está **abierto como pestaña** en la consola (la consola
  reporta sus pestañas con `POST /api/presence`, con latido y TTL en `lib/presence.js`).
  Un vínculo explícito (`telegram:session:<id>`) sigue avisando siempre, sin depender
  de la presencia. Sumar otro proveedor es implementar la misma interfaz en `channels/`.
- **Responder continúa esa sesión**: al avisar, `notify` deja el chat apuntando a la
  sesión del aviso (`telegram:chat:<chatId>` y `telegram:session:<id>`), así el
  mensaje siguiente entra a **esa** conversación y no a la propia del bot. La primera
  vez agrega "respondé acá para seguir esta sesión". Antes el vínculo era de una sola
  dirección: el aviso llegaba y la respuesta caía en otra sesión.
- **Formato**: el aviso de cierre viaja con `parse_mode: 'HTML'`
  (`toTelegramHtml` en `telegram/text.js`: escapa primero y convierte `**negrita**`,
  `` `code` `` y bloques ``` ``` ```); si Telegram rechaza el HTML se reenvía sin
  formato en vez de perder el mensaje.
