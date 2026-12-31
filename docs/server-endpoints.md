# Endpoints del server

> Movido de `AGENTS.md`. La tabla completa de rutas de `/api/*`. Es la referencia que vigila `test/docsSync.test.js`.

| Endpoint | Que hace |
|---|---|
| `GET /api/health`, `GET /api/providers`, `GET /api/models?provider=` | estado, proveedores y modelos |
| `PUT /api/providers/:id`, `DELETE`, `POST /api/providers/:id/test` | alta/baja/edicion y prueba |
| `GET/PUT /api/settings` | provider/model activos, límites (`maxRounds`/`maxTokens`/`maxDurationMs`/`maxOutputTokens`), `promptCaching`, la **política de permisos** por tool (`permissions`) y `appName` (nombre del ícono de la PWA; vacío = el nombre de la PC, que se expone como `hostName`) |
| `GET /api/auth/me`, `POST /api/auth/login`, `POST /api/auth/logout` | sesión de la consola (cookie firmada; `/api/auth/me` la consulta) |
| `GET/POST /api/sessions`, `GET/DELETE /api/sessions/:id` | sesiones + mensajes (`POST` acepta `cwd`). `GET .../:id?limit=&before=` pagina el historial (`hasMore` + `oldestCursor`); sin `limit` devuelve todo |
| `POST /api/sessions/:id/note` | agrega una nota al historial como mensaje `user` **sin** correr el modelo (la salida de `!` se agrega al chat con esto; `409` si hay un run en curso) |
| `POST /api/sessions/:id/truncate` | borra desde `fromId` (editar/regenerar/borrar en la consola) |
| `POST /api/sessions/:id/summary` | resumen en texto **sin** tocar el historial (`/resumen`; `/audioresumen` lo reproduce) |
| `POST /api/sessions/:id/compact` | resumen + borra el historial y lo guarda como `summary` de la sesion |
| `GET /api/sessions/:id/checkpoints`, `POST /api/sessions/:id/rewind` | turnos con checkpoint y deshacer (restaura archivos + trunca) |
| `DELETE /api/sessions/:id/messages` | limpia el historial de la sesión (guarda un resumen antes) |
| `GET /api/projects`, `DELETE /api/projects?cwd=` | proyectos recientes y borrado de todas las sesiones de uno |
| `GET/POST /api/schedules`, `PUT/DELETE /api/schedules/:id`, `POST /api/schedules/:id/toggle`, `POST /api/schedules/:id/run` | tareas programadas (CRUD + on/off + correr ahora). `run` responde `202` con `runId` para una tarea `agent` (`409` si ya está corriendo) y `200` sincrónico para `shell` |
| `GET /api/schedules/:id/runs`, `GET /api/schedules/runs/:runId` | historial de corridas de la tarea (`?limit=`, default 30, tope 200) y el informe de una corrida; el listado de tareas trae `runCount` y `lastRunAt` |
| `GET/PUT /api/memory`, `GET/PUT/DELETE /api/memory/:name` | memoria durable del proyecto (índice + un tema por archivo); `?cwd=` acota al proyecto de la sesión |
| `GET /api/db-schema?cwd=` | esquema de la base del proyecto (solo lectura): motor, tablas con sus columnas y marcas PK/NN/UNIQUE/FK, posiciones del canvas, relaciones y el índice markdown de `.tamnora/db-schema/`; `cwd` elige la carpeta (`400` si no existe) |
| `PUT /api/db-schema/layout` | guarda las posiciones del canvas: `{ positions: [{ table, x, y }] }` (arrastre) o `{ auto: true, cwd? }` (**auto-ordenar**: una columna por nivel de dependencia de las FK). `404` sin esquema, `400` con una tabla inexistente o coordenadas inválidas |
| `GET/POST /api/skills`, `GET/PUT/DELETE /api/skills/:id`, `POST /api/skills/:id/toggle`, `POST /api/skills/import` | skills (CRUD, on/off, importar por ref/URL de skills.sh; `?cwd=` acota al proyecto) |
| `POST /api/autoskill` | corre el CLI oficial `npx autoskills` en la carpeta de la sesión: sin `yes` va con `--dry-run` y devuelve lo que instalaría (`?cwd=` acota) |
| `GET /api/agents`, `GET/PUT/DELETE /api/agents/:id`, `POST /api/agents/:id/toggle` | subagentes (CRUD, on/off; `AGENT.md` en la casa o en `.tamnora/agents`; `?cwd=` acota al proyecto) |
| `GET /api/mcp`, `PUT/DELETE /api/mcp/servers/:id`, `POST /api/mcp/reload` | servidores MCP guardados (editar/borrar y recargar; `?cwd=` acota a los que aplican a esa carpeta) |
| `GET /api/jobs`, `POST /api/jobs/:id/stop`, `POST /api/jobs/stop-all` | trabajos en segundo plano: `active` + `recent` (y los topes vigentes) por `?sessionId=`; parar uno o todos (kill switch). El alta no es una ruta: es `task({ background: true })` desde el turno (ver `docs/coordinador.md`) |
| `GET /api/hooks`, `GET /api/plugins`, `POST /api/hooks/reload`, `POST /api/plugins/reload` | hooks y plugins locales cargados (solo lectura) y recarga en caliente |
| `GET /api/search?q=` | busca en titulos de sesion y contenido de mensajes (para la command palette) |
| `GET /api/folders` / `POST /api/folders` | navegador y creacion de carpetas (solo loopback) |
| `GET /api/files`, `GET /api/files/dirs`, `GET /api/files/content`, `GET /api/files/raw` | explorador del workspace: listado, **árbol de carpetas** (para `/static-server`), preview de texto y archivo en crudo (imágenes, svg inline con CSP propia y **pdf** inline para verlo en el visor; `download=1` para bajar cualquier tipo) |
| `POST /api/files/create`, `PUT /api/files/content`, `POST /api/files/rename`, `DELETE /api/files`, `POST /api/files/upload` | CRUD del explorador: crear, editar, renombrar, eliminar y subir (base64; la subida crea la carpeta destino si no existe, y el chat la usa para los adjuntos en `adjuntos/`); confinado al workspace, protege `.git`/`.tamnora` (solo loopback) |
| `POST /api/files/preview` | prepara la vista previa de un archivo arrancando un **dev server** estático en procs (exige `processes.enabled`; solo loopback) |
| `POST /api/files/preview-inline` | vista previa de un archivo **sin dev server**: devuelve la URL bajo `/api/preview/:id/*` (solo loopback) |
| `POST /api/files/pdf` | exporta a un **PDF A4** el documento imprimible que manda la consola: lo imprime con el Chrome/Edge headless y lo devuelve como archivo (`application/pdf`, con `Content-Disposition`) (solo loopback) |
| `GET /api/preview/:id/*` | sirve el archivo y sus assets relativos de una vista previa abierta (id aleatorio que vence a los 30 min; `Content-Security-Policy: sandbox`, sin `allow-same-origin`) |
| `GET /api/instructions?cwd=&context=` | mide `AGENTS.md` (bytes, tokens, % de la ventana) y lo parte por secciones para `/evaluar-agents`; lista las reglas por path (solo lectura) |
| `GET /api/screenshots/:name` | captura PNG del tool `screenshot` (vive en la casa, no en el workspace) |
| `GET /api/git/status`, `GET /api/git/diff?path=&staged=` | estado del arbol git y diff por archivo (solo loopback, solo lectura) |
| `POST /api/shell` | comando de shell directo en el workspace (comando `!` de la consola; solo loopback) |
| `GET /api/procs`, `GET /api/procs/detect?cwd=`, `GET /api/procs/config?cwd=`, `PUT /api/procs/config`, `POST /api/procs/start`, `DELETE /api/procs/:id`, `GET /api/procs/:id/logs`, `POST /api/procs/:id/stop` | pestaña **procs**: procesos de dev declarados (ejecución con allowlist), su estado, la config del proyecto y quitar de la lista los detenidos |
| `POST /api/static-server` | sirve una carpeta del proyecto con Node (incluido), Python, Python 3 o PHP; elige puerto (8000 → 8080) y deja el proceso en **procs** (solo loopback) |
| `GET /api/ports/:port`, `POST /api/ports/kill` | estado de un puerto y matar su proceso (`/port`, `/portkill`; solo loopback) |
| `POST /api/chat` | **SSE**: `start`, `text`, `reasoning`, `usage`, `stall`, `retry`, `trim`, `tool_call`, `tool_result`, `verify`, `objective`, `agent_*`, `done`, `warning`, `error` (los de progreso llevan `say`: la frase hablada); con `interrupt: true` cancela el run en curso y espera a que termine antes de arrancar el nuevo; con `objective` corre el **agente por objetivo** (ver más abajo) |
| `POST /api/sessions/:id/stop` | cancela el run en curso de la sesion |
| `GET/POST /api/sessions/:id/autonomy` | full autónomo de la sesión (`/full-autonomo si\|no`): aprueba permisos y `ask_user` sin intervención; vive en memoria |
| `GET /api/sessions/:id/stream?from=` | **SSE** de reconexion: reproduce el run log y sigue en vivo (`resumed`, `idle`) |
| `GET /api/state` | **la verdad**: snapshot chico con `running`/`awaiting` de cada sesion + permisos pendientes (sin mensajes) |
| `GET /api/events` | **SSE** global (uno por pestana), solo atajo de latencia: `snapshot`, `run_start`, `run_end`, `permission`, `permission_resolved` |
| `GET /api/summary?days=` | vista **resumen** de la consola: sesiones (y proyectos), turnos por dia (un turno = un mensaje del usuario) con el delta de ayer, tokens, tools mas usadas, sesiones recientes (con su estado y tokens) y tools/proveedores del modo activo |
| `GET /api/permissions`, `POST /api/permissions/:askId` | permisos pendientes (`?sessionId=`) y resolverlos |
| `GET /api/sessions/:id/agents` | subagentes del turno (estado + resumen) |
| `GET /api/sessions/:id/tool-result?callId=` | resultado completo de un tool-call persistido |
| `GET /api/tts?texto=&voice=&rate=` | sintesis de voz (MP3, Edge Read Aloud) para el player de la consola |
| `GET/PUT /api/tts/settings` | ajustes de voz (`app.json` -> `tts`: `enabled`, `voice`, `rate`, `announce`, `model` para sintetizar con el proveedor) |
| `GET /api/tts/voices?filter=es-` | catalogo de voces (cacheado 10 min) |
| `POST /api/transcribe`, `GET/PUT /api/transcribe/settings` | audio (data URL base64) -> texto (dictado), y ajustes de transcripción |
| `GET/PUT /api/imagegen/settings` | ajustes de generación de imágenes (`app.json` → `imageGen`: `provider`, `model`, `size`) |
| `GET/PUT /api/profile` | perfil del usuario (`app.json` -> `profile`); se inyecta en el prompt |
| `POST /api/presence` | pestañas abiertas de la consola (habilita los avisos de Telegram) |
| `GET /api/channels`, `PUT /api/channels/telegram`, `POST /api/channels/telegram/test` | canales de mensajería (estado de los tres, ajustes de Telegram y prueba del token) |
| `PUT /api/channels/email`, `POST /api/channels/email/test` | ajustes del canal de correo (IMAP/SMTP, remitentes autorizados, avisos) y prueba de la sesión IMAP; la clave se guarda en `app.json` y se devuelve enmascarada |
| `PUT /api/channels/whatsapp`, `POST /api/channels/whatsapp/test` | ajustes de WhatsApp (token, phone number id, destinatarios, avisos) y prueba del número contra la Cloud API |
| `GET /api/update` / `POST /api/update` | version nueva (cache) y actualizar con un click (`POST` solo loopback, reinicia el server) |
| `POST /api/server/restart` | reiniciar el server (`/server-reload`; script detached que lo relanza con el mismo comando; solo loopback) |
| `POST /api/bridge/reload` | abrir o reiniciar el puente de tailscale y devolver su URL (`/bridgereload`; solo loopback) |
| `POST /api/power` | apagar (`shutdown`) o reiniciar (`restart`) la máquina (`/apagar-pc`, `/reiniciar-pc`; solo loopback; 5 s de gracia) |
| `GET /api/autostart`, `POST /api/autostart` | estado del arranque automático del server y instalarlo/quitarlo (`/inicio-automatico`; `POST` solo loopback) |
| `GET /` | consola web (vanilla JS, sin build) |
