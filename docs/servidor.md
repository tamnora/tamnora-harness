# Servidor, runs y estado

> Movido de `AGENTS.md`. El server HTTP, la casa, la autenticacion, los runs durables y la fuente de verdad del estado.

## Servidor y consola web

`harness/packages/server` es un HTTP **sin dependencias** (`node:http`) que reusa el
engine del core. `createTamnoraServer({ cwd, dbPath, ... })` no escucha hasta llamar
`listen()` (util en tests con `port: 0` y `dbPath` a un archivo temporal).

```bash
pnpm serve                     # consola en http://127.0.0.1:4517 (bin tamnora-server, primer plano)
pnpm tamnora server --init     # daemon: crea la casa y arranca en segundo plano
pnpm tamnora server --status   # estado   ·   --stop   ·   --reload   ·   --logs --follow
pnpm tamnora doctor --voz       # verifica Node, casa, puerto, base, version nueva y el servicio de voz
pnpm tamnora db                 # base de la casa: tamano, ocupacion y sesiones (--vacuum, --prune-days)
```

- **Rutas** (`register*` en `routes/`): `route(method, pattern, handler)` separa el
  pattern por `/` y matchea por cantidad de segmentos, con `:param` para un
  segmento. Un **`*` final** captura el resto del camino en `params.rest`
  (`/api/preview/:id/*`), que es lo que deja servir los assets de una vista previa
  con subcarpetas sin un segmento por nivel.
- **Navegador opt-in**: `tamnora server` **no** abre la consola sola; `--web` la
  abre en el navegador predeterminado al quedar escuchando (tambien si ya estaba
  corriendo). El flag viaja al hijo detached (el hijo es quien hace `listen()`).
  El helper es `openBrowser` (`core/src/open.js`) y es best-effort: si no hay
  navegador solo avisa y sigue. En Windows usa `rundll32` justamente para **no**
  pasar la URL por un shell.

- **Casa de Tamnora** (`core/src/config/home.js`): `TAMNORA_HOME` (o `--home`) o el
  directorio de datos del sistema (`%APPDATA%\tamnora`, `~/Library/Application Support/tamnora`,
  `~/.config/tamnora`). Guarda `app.json`, `tamnora.db`, `logs/` y `runtime.json`.
- La **base SQLite es global** (no por proyecto): proveedores y claves son unicos
  entre proyectos. `databasePath()` la resuelve en la casa; `TAMNORA_DB` la
  sobrescribe (tests).
- El daemon (`cli/src/commands/server.js`) escribe `runtime.json` + `.tamnora.pid`,
  lanza el hijo detached (`TAMNORA_DETACHED=1`) y lo detiene con `killPid`
  (`cli/src/lib/daemon.js`).
- **Autenticacion** (`server/src/auth.js` + `routes/auth.js`): cookie de sesion
  firmada (HMAC, HttpOnly), CSRF (`x-csrf`), lockout por intentos y `isSecure`
  detras del bridge. Si hay usuario en `app.json`, **toda** `/api/*` pide sesion
  salvo `/api/health`, `/api/auth/me` y `/api/auth/login`. El usuario se maneja
  por CLI: `tamnora user --name <n> --password <p>` (hash scrypt + `pv`). El
  lockout es **por IP** (rotar el `username` no lo esquiva) y el login corre las
  dos verificaciones siempre (sin cortocircuito de timing).
- **Guardas de request, siempre activas** (`lib/workspace.js`, con o sin auth):
  las mutaciones de `/api/*` rechazan un `Origin` que no sea el propio server
  (cierra el CSRF drive-by desde una web ajena) y todo `/api/*` valida el `Host`
  contra nombres de confianza (IP literal, `localhost`, hostname de la maquina,
  `*.ts.net` o `config.server.allowedHosts`) contra el DNS
  rebinding. `body.yes` y `body.baseUrl` solo valen en conexiones **locales**
  (con el bridge de tailscale siguen valiendo: entra por loopback), y
  `body.tools` se **intersecta** con las tools del modo (un request no puede
  ampliar el toolset de Plan).
- **Cabeceras de seguridad** (`server/src/lib/securityHeaders.js`): toda respuesta
  lleva `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options` y
  `Permissions-Policy`, y el HTML (consola + landing) sale con **CSP estricta**
  (`script-src 'self'`: los unicos scripts son los modulos propios; lo que era
  inline en `index.html`/`landing/index.html` ahora vive en `public/boot.js` y
  `public/landing/boot.js`, que aplican tema/fuentes antes del primer paint). La
  CSP **no** va en `/api/*` (no protege un JSON). Salida de emergencia si algo la
  bloquea: `server.csp` en `tamnora.json` → `enforce` (default) | `report-only` |
  `off`. La cubren `test/securityHeaders.test.js` y `test/markdownSecurity.test.js`
  (regresion XSS del renderer de markdown: escape de etiquetas, `javascript:` en
  enlaces y los marcadores internos `\uE000`, que ya no se pueden forjar desde el
  texto).

- **Acciones sobre la máquina** (`routes/system.js` + `lib/power.js` / `lib/autostart.js`):
  `POST /api/power` (`shutdown`|`restart`) apaga o reinicia la máquina con
  `shutdown /s|/r /t 5` en Windows (`osascript` en macOS, `shutdown -h|-r now` en
  Linux); el margen de 5 s deja salir la respuesta y se puede cancelar con
  `shutdown /a`. `GET/POST /api/autostart` informa y cambia el arranque automático
  corriendo el mismo `tamnora autostart install|remove --home <casa>` del CLI (la
  ruta del lanzador se importa de `cli/src/commands/autostart.js`, no se copia).
  Las dos son **solo loopback**.
- **Full autónomo por sesión** (`GET/POST /api/sessions/:id/autonomy`): enciende el
  mismo `autoApproved` que el botón *autorizar todo* de una tarjeta de permiso, y
  además **responde solo los `ask_user`**: `onQuestion` devuelve la directiva
  `full autónomo: decidí vos` en vez de emitir el formulario y esperar 15 minutos.
  Vive en memoria (se pierde al reiniciar el server).
- **Runs durables** (`server/src/lib/runManager.js` + tabla `session_events`):
  desconectar el cliente **no cancela** el run (solo se cancela con `.../stop` o
  abortando entre tools). `POST /api/sessions/:id/stop` aborta el `AbortController`
  del run y **deniega los permisos pendientes de esa sesion** (`approvals.cancelForSession`)
  para que el bucle se desenrolle. El abort llega hasta el provider (`readOpenAISSE`/`readNDJSON`
  son abortables) y hasta las `tools` de larga duracion (`bash` se mata al abortar): el boton
  **detener** de la consola corta el stream local y pide el stop al server. Cada evento se
  persiste con un cursor (`id`) y `GET /api/sessions/:id/stream?from=` lo reproduce. La consola
  reconecta sola y reconstruye el turno en curso (`attachRun`).
- **SSE resumible** (`server/public/runStream.js`, testeado en `test/runStream.test.js`):
  por el tunel una conexion puede quedar colgada **sin cerrar el socket**, y
  `reader.read()` espera para siempre. `streamSse` tiene un **watchdog de
  silencio** (45 s; 30 s para el canal global, re-armado con *cualquier* byte
  porque el heartbeat es un comentario `: ping` que nunca llega a `onEvent`),
  recuerda el `id:` del ultimo frame y `followRun` reconecta con backoff
`[1,2,4,8,10] s`. `followRunSession` es la unica duena de un run: un
   `AbortController` externo (el que dispara el boton `parar`) mas uno por intento;
   al reconectar **no** se vuelve a pintar el pane, porque borraria el mensaje del
   asistente en vuelo y sus tarjetas de tools. El cursor se puede arrastrar entre
   runs sin riesgo: `session_events.id` es `AUTOINCREMENT` y `clearSessionEvents`
   es un `DELETE`, asi que los ids **no** se reinician y un `?from=` viejo nunca
   saltea eventos. Los `AbortError` **ni los `eventHandler`** reintentan: una
   excepcion del handler de la consola es un bug, no una caida del transporte, y
   si se reintentara taparia el sintoma con un "reconectando" eterno.
- **La verdad es `/api/state`, no un stream** (`routes/state.js` +
  `public/reconcile.js` + `test/reconcile.test.js`). Un snapshot chico en un solo
  request: sesiones (`running`/`awaiting`) + permisos pendientes, **sin
  mensajes**. El cliente lo reconcilia con `diffState` — que es **puro y
  testeado**— y decide enganchar/desenganchar/recargar. Los SSE son **atajos de
  latencia**: si se caen, se pierde inmediatez, no correctitud. Esto existe
  porque un SSE se cuelga en cualquier enlace movil y porque **iOS congela los
  timers y mata los SSE al mandar la pestana a background**.
  - `pollDelayMs` **adapta la cadencia**: 5 s con un permiso pendiente (algo te
    esta esperando), 10 s con un run activo, 25 s idle.
  - `applyState` es el unico que decide. Antes la misma decision estaba
    repartida en el canal global, un sweep y `notePermission`, y se contradijian.
  - `toDetach` **apaga el turno local** (`setWorking(false)`): si el stream del run
    se pierde, el `finally` que marca el fin nunca corre y la pestaña de la sesion
    quedaba con el `.tab-spinner` girando para siempre. Un `toDetach` dentro de los
    2 s de marcado el turno se ignora: la consola pone `working` antes de que el
    POST llegue al server.
  - Los fallos **se ven**: `#sb-sync` muestra "sin sincronía" con el motivo en el
    tooltip. Antes cada camino era un `.catch(() => null)`, con lo que un fallo
    de red se veia **exactamente igual** que "no hay nada pendiente".
  - El sidebar se dibuja del snapshot (`renderSessions`), no de su propio GET:
    un solo camino de datos.
- **Canal global** (`routes/events.js`): un SSE por pestana con
  `run_start`/`run_end`, `permission`/`permission_resolved` y un `snapshot` al
  conectar. **No decide nada**: cada evento dispara `reconcile()`. Solo acorta
  el retardo. **Filtra el detalle del turno**: `subscribeAll` ve cada parcial de
  texto de todos los runs y reenviarlos duplicaria el stream por sesion. El ciclo
  de vida sale de `runManager.announce()`, que **no persiste** (si lo hiciera
  desalinearia `?from=`).
- **Permisos pendientes = estado, no evento** (`lib/approvals.js`): el broker
  guarda tambien el `meta` de que se pidio (`ask(id, meta)`) y expone `list()`.
  Sin esto un permiso vivia **solo** dentro del stream SSE de su sesion: un
  cliente sin ese stream no tenia forma de enterarse de que la IA estaba
  esperando una decision suya, y recargar la pagina lo dejaba bloqueado para
  siempre (`approvals.ask()` es en memoria). Por eso existen `GET
  /api/permissions`, `permissions` en el detalle de sesion y `awaiting` en
  `/api/state`. Y `renderPane` los repinta: `replaceChildren` los borra, asi que
  sin eso la tarjeta se ve y al primer re-render desaparece.
- **El permiso se decide desde cualquier parte** (`#perm-banner`): banner en el
  composer, **no descartable**, con `denegar`/`permitir una vez`/`autorizar
  todo`. Resuelve con `POST /api/permissions/:askId`, indexado por `askId` y no
  por stream — por eso se puede autorizar **sin estar enganchado al run y desde
  cualquier pestana o sesion**. Junto a el, `document.title` con `(⚠ n)` y el
  favicon con punto rojo: cuando iOS manda la pestana a background, titulo y
  favicon son las **unicas** señales disponibles.
- **Escribir con otro cliente usando la sesion**: `POST /api/chat` devuelve 409 si
  ya hay un run; la consola saca lo que dibujo, avisa y **encola** el mensaje en la
  cola visible (que se drena sola). El evento `user` se emite antes de persistirse,
  asi que un cliente observador lo dibuja desde el evento (con guarda
  anti-duplicado para la reconexion). Los permisos `ask` son compartidos: el
  `askId` que ve una ventana es el mismo en todas.
- **Subagentes** (`server/src/lib/tasks.js`): la tool `task` delega en un
  subagente con contexto y toolset propios (solo lectura por defecto, `plan`).
  Los eventos salen con `agentId` (`agent_start`, `text`/`tool_*` con `agentId`,
  `agent_end`) y la consola los anida en una tarjeta plegable; el resumen final
  llega como resultado de la tool. Config: `agents.maxRounds`.
- **Carpeta de trabajo por sesion**: cada sesion guarda su `cwd` y las tools se
  confinan a ese root (`createTools({ root: session.cwd })`).
- **Tipo de agente por sesion**: cada sesion guarda su `provider`/`model` (columnas
  de `sessions`) y su `mode` (`meta.mode`), asi que dos pestañas pueden correr con
  proveedor/modelo/modo distintos. `POST /api/chat` los toma de la sesion salvo que
  el cuerpo los pise, y `PUT /api/sessions/:id` los fija sin correr. En la consola,
  abrir una sesion aplica su tipo a los controles compartidos y cambiarlos lo
  persiste en la sesion (y en `settings` como default de las nuevas); `POST
  /api/sessions` hereda los activos.
- Watchdog de estancamiento (`stallWarnMs`, default 90 s) → evento `stall` (⚠).
- Resiliencia (`core/src/providers/resilience.js`): `runAgent` reintenta cada
  ronda con backoff ante errores transitorios (429/5xx/red) **solo si la ronda no
  emitio contenido** (evento `retry`) y cancela entre rondas/tools si abortan.
- Contexto (`core/src/agent/context.js`): si llega `contextTokens` (la consola
  envia ~80% del contexto del modelo), `runAgent` recorta tool-results viejos y
  descarta los grupos mas antiguos **sobre una copia** (evento `trim`); `working`
  queda completo para persistir con indices estables.
- Parciales SSE con throttle de 300 ms (`createPartialThrottle` en `routes/chat.js`).
- Tokens: los parsers capturan `usage`; `runAgent` agrega por ronda y lo persiste en
  `messages.tokens_in/out`.
- **Agente autonomo**: `runAgent` sigue hasta que el modelo deja de pedir tools
  (`end_turn`); `maxRounds` es un techo de seguridad **opcional** (0 = sin limite,
  default). Los frenos son: **no-progreso** (una misma llamada `name+args` repetida
  `repeatLimit` veces, default 3, deja de ejecutarse; 2 rondas sin llamadas nuevas
  cortan con `stopReason: 'no_progress'`) y presupuestos opcionales `maxTokens` /
  `maxDurationMs` (`stopReason: 'budget'`). Al cortar, una **ronda final** sin tools
  pide un resumen (`wrappedUp: true`) para no quedar sin respuesta. Antes de cortar por
  no-progreso se da **una ronda extra** con una pista (`NO_PROGRESS_HINT`): si te falta
  una capacidad, pedila o instalala; si no, respondé. La consola ofrece
  el boton **Continuar** (`continuable` en el evento `done`); en Telegram se
  responde "continua". `maxRounds`/`maxTokens`/`maxDurationMs`/`maxOutputTokens` se
  pueden fijar en `tamnora.json` o persistir desde `PUT /api/settings` (pestaña
  **Límites** de la consola, donde también vive `promptCaching`).

## Tareas programadas y deshacer

- **Tareas programadas** (`core/src/schedule/cron.js` puro + `server/src/lib/scheduler.js`):
  specs `every N m|h`, `hourly`, `daily HH:MM` o cron (5 campos con `*`, listas,
  rangos, pasos). La tabla `schedules` guarda `type` (`agent` | `shell`), `spec`,
  `payload`, `cwd` y `next_run`. El scheduler (`ctx.scheduler`) hace un tick cada
  30 s: `shell` usa la allowlist de `procs`; `agent` corre un turno headless en una
  sesión efímera con auto-approve (reusa `runManager`, así los canales notifican
  solos). Cada corrida guarda su informe en `schedule_runs` (retención de 30, con
  la sesión que la abrió) y una tarea no corre dos veces a la vez. Se manejan con
  `/api/schedules` (CRUD + `run` + `runs`) y la vista **Tareas** de la consola.
- **Checkpoints/deshacer** (`server/src/lib/checkpoints.js`): por el seam
  `tool.before`, antes de cada `write`/`edit` se guarda la pre-imagen del archivo en
  la casa (`checkpoints/<sessionId>.json`), indexada por el id del mensaje del
  usuario. `POST /api/sessions/:id/rewind { turn }` restaura los archivos y trunca
  el historial; `GET /api/sessions/:id/checkpoints` lista los turnos. La consola
  ofrece **deshacer cambios** en el menú de cada mensaje del asistente.
