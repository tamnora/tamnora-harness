# Canales de mensajeria

> Movido de `AGENTS.md`. Telegram: permisos con botones, vinculos de sesion, proyecto por chat, avisos y formato.

`server/src/lib/channels/` abstrae los canales (`stop`, `notify`) y hoy implementa
**Telegram** (`channels/telegram.js`, long polling). Soporta texto, imágenes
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
