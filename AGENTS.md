# AGENTS.md

## Descripcion del proyecto

**Tamnora Harness**: un harness local para IAs, CLI-first (estilo opencode), en
**Node puro**. El engine vive en `harness/packages/core` y el CLI en
`harness/packages/cli`; el server HTTP y la consola web en `harness/packages/server`.

- `core/` — engine Node: agente, providers, tools, MCP, config, storage (SQLite), eval.
- `cli/` — bin `tamnora` (run | eval | mcp | serve | init | REPL | TUI).
- `server/` — HTTP + SSE sin dependencias + consola web (`public/`).
- Acceso remoto: `tamnora bridge` abre un tunel tunnelmole (`lib/tunnel.js`) y
  muestra un QR (`lib/qr.js`) para abrir la URL publica desde el celular.

El chat SPA (Tamnora Chat) es **otro repositorio** (`tamnora-chat`); no hay codigo
compartido con este.

La raiz del repo es el paquete publicable `@danieltmn/tamnora` (ver `package.json`).

## Comandos

Usar **pnpm** (hay `pnpm-lock.yaml`; no usar npm ni yarn para desarrollar). Todo se
corre **desde la raiz**:

```bash
pnpm tamnora <cmd>  # CLI/TUI del harness (run | eval | mcp | serve | init | REPL · sin args = TUI)
pnpm serve          # consola web del harness en localhost
pnpm mock           # proveedor local de prueba (OpenAI-compatible + Ollama)
pnpm test           # tests (node:test)
pnpm lint           # ESLint
```

El harness corre con **cwd = raiz del repo**: lee el `AGENTS.md` y el `tamnora.json`
de ahi, y guarda el estado en la base global de la casa de Tamnora. Los scripts de `pnpm tamnora` /
`pnpm serve` invocan los bins **por path**, no con `pnpm --filter`; cambiarlo moveria
el cwd y `loadInstructions` dejaria de encontrar las instrucciones **en silencio**
(no tira error si el archivo no existe).

Antes de dar por terminado un cambio, ejecutar `pnpm lint` y `pnpm test`.

## Estructura

```
harness/
  packages/
    core/          # @tamnora/core — engine Node: agent, providers, tools, mcp, config, storage (SQLite), eval
    cli/           # @tamnora/cli — bin `tamnora` (run | eval | mcp | serve | init | REPL)
    server/        # @tamnora/server — HTTP + SSE sin dependencias + consola web (public/)
  scripts/
    mock-provider.mjs     # proveedor local de prueba (OpenAI-compatible + Ollama)
    mcp-echo-server.mjs   # servidor MCP stdio de demo (tools `echo` y `add`)
    example-dataset.jsonl # dataset de ejemplo para `pnpm tamnora eval`
  tamnora.example.json    # plantilla de tamnora.json
pnpm-workspace.yaml  # workspace de pnpm: harness/packages/*
eslint.config.js     # ESLint: consola del server (browser) y node (harness)
```

- Los tres paquetes del harness se mantienen **siblings a la misma profundidad**:
  `cli` y `server` alcanzan a `core` por rutas relativas
  (`../../../core/src/index.js`). No moverlos a distinta profundidad sin cambiar
  esos shims. Se publican **dentro** del paquete raiz (`files`), y siguen `private`.
- Las rutas en `tamnora.json` y en el `command`/`args` de los servidores MCP son
  **relativas al cwd** (la raiz), no a `harness/`.

## Harness local (CLI-first)

```bash
pnpm tamnora                      # consola TUI full-screen (REPL si no hay TTY)
pnpm tamnora repl                 # REPL de linea
pnpm tamnora run "hola" --provider openrouter --model <id>
pnpm tamnora eval <dataset.jsonl> --model <id> [--trials N]
pnpm tamnora init                 # crea tamnora.json
```

- Config en `tamnora.json` (ver `harness/tamnora.example.json`) + instrucciones desde `AGENTS.md`.
- Estado en la base global de la casa (SQLite via `node:sqlite`, sin dependencias nativas).

### Consola TUI

`harness/packages/cli/src/tui/` implementa una consola full-screen (estilo
opencode/codex) **sin dependencias**: alt-screen, modo raw, render incremental y
parser de teclas propio.

- `layout.js` — renderer **puro** (`render(state, {cols, rows})` → `{ frame, cursor }`).
- `keys.js` — `parseKeys(input)` → acciones (`char`, `enter`, `backspace`, `up/down`, `interrupt`, `clear`).
- `app.js` — loop: raw mode, resize, streaming del agente, aprobacion interactiva de permisos `ask` (`y/N`).
- `keys.js` parsea tambien `←/→`/`home`/`end`/`delete`, `pgup/pgdn` y **bracketed paste** (`\x1b[200~…\x1b[201~]`), que entra como un solo pegado.
- Atajos: `enter` enviar · `↑/↓` historial · `←/→` cursor · `home/end` · `pgup/pgdn` scroll · `ctrl+l` limpiar · `ctrl+c` cancelar/salir · `/salir` `/limpiar`.
- `--mode agent|plan` limita las tools y agrega el prompt del modo. El header muestra `ctx <tokens>`.
- La terminal se restaura en `exit`/`SIGTERM`; el paste se habilita con `?2004h`.

### Proveedores y ajustes

Los proveedores y la seleccion activa viven en **SQLite** (tablas `providers` y
`settings`), fuera de `tamnora.json` (secretos en `.tamnora/`, gitignored).

- `composeProviderSettings({ providerId, stored, config, customProviders })` (en
  `config/providers.js`) mezcla el registro guardado sobre `tamnora.json`.
- El CLI (`run`/`repl`/`eval`/`tui`) y el server resuelven con `resolveCliProvider` /
  `ctx.providerSettings`: **provider y modelo activos** salen de `settings`, con
  fallback a `config.provider`/`config.model`.
- API keys: se guardan por proveedor (`apiKey: "env:VAR"` soportado) y se devuelven
  **enmascaradas** al cliente (`apiKeyHint`).

### Tools locales

Tools confinadas al **workspace** (`harness/packages/core/src/tools/`), con guarda
de rutas (`resolveInRoot`) y permisos:

| Tool | Que hace |
|---|---|
| `read` / `list` / `glob` / `grep` | explorar y leer el workspace |
| `write` / `edit` | crear/sobrescribir y reemplazo exacto (`replaceAll` opcional); devuelven un **diff** (`tools/diff.js`) que la consola colorea |
| `bash` | comando en el root del workspace (timeout, cap de output) |
| `fetch_url` | GET http(s) y devuelve el contenido (HTML→texto); bloquea hosts privados; `raw` para el cuerpo crudo |
| `git_status` / `git_diff` / `git_log` | estado, diff y log (solo lectura, `allow`) |
| `git_commit` | `add` opcional + `commit`; **no** hace push (`ask`) |

- Permisos en `tamnora.json` → `permissions`: `allow` \| `ask` \| `deny` (por tool o
  mapa de patrones para `bash`). Default: lectura `allow`, escritura/bash `ask`.
- En headless, `ask` se **deniega** salvo `--yes`. En el REPL, `ask` pregunta por consola.
- `--tools read,list,grep` limita las tools; `--no-tools` las desactiva.

### Evaluacion

`pnpm tamnora eval <dataset.jsonl>` corre una matriz tareas × modelos × trials, cada
tarea en un **workspace aislado** (con `fixture` opcional), y evalua con **scorers**:
`exact`, `contains`, `regex`, `jsonSchema`, `toolCalled`, `fileExists`, `fileContains`,
`script`, `llmJudge`.

- `expect` acepta string, objeto o lista: `{ "expect": [{ "toolCalled": "write" }, { "fileContains": { "path": "x.txt", "value": "hi" } }] }`.
- Flags: `--trials`, `--concurrency`, `--judge-model`, `--tools`, `--yes`, `--json`.
- Resultados y resumen en la base global (`runs`, `run_results`).

### Servidor y consola web

`harness/packages/server` es un HTTP **sin dependencias** (`node:http`) que reusa el
engine del core. `createTamnoraServer({ cwd, dbPath, ... })` no escucha hasta llamar
`listen()` (util en tests con `port: 0` y `dbPath` a un archivo temporal).

```bash
pnpm serve                     # consola en http://127.0.0.1:4517 (bin tamnora-server, primer plano)
pnpm tamnora server --init     # daemon: crea la casa y arranca en segundo plano
pnpm tamnora server --status   # estado   ·   --stop   ·   --reload   ·   --logs --follow
pnpm tamnora doctor            # verifica Node, casa, puerto y base
```

- **Casa de Tamnora** (`core/src/config/home.js`): `TAMNORA_HOME` (o `--home`) o el
  directorio de datos del sistema (`%APPDATA%\tamnora`, `~/Library/Application Support/tamnora`,
  `~/.config/tamnora`). Guarda `app.json`, `tamnora.db`, `logs/` y `runtime.json`.
- La **base SQLite es global** (no por proyecto): proveedores y claves son unicos
  entre proyectos. `databasePath(cwd)` la resuelve y migra una vez la legacy
  `<cwd>/.tamnora/tamnora.db`. `TAMNORA_DB` la sobrescribe (tests).
- El daemon (`cli/src/commands/server.js`) escribe `runtime.json` + `.tamnora.pid`,
  lanza el hijo detached (`TAMNORA_DETACHED=1`) y lo detiene con `killPid`
  (`cli/src/lib/daemon.js`).
- **Autenticacion** (`server/src/auth.js` + `routes/auth.js`): cookie de sesion
  firmada (HMAC, HttpOnly), CSRF (`x-csrf`), lockout por intentos y `isSecure`
  detras del tunel. Si hay usuario en `app.json`, **toda** `/api/*` pide sesion
  salvo `/api/health`, `/api/auth/me` y `/api/auth/login`. El usuario se maneja
  por CLI: `tamnora user --name <n> --password <p>` (hash scrypt + `pv`).

| Endpoint | Que hace |
|---|---|
| `GET /api/health`, `GET /api/providers`, `GET /api/models?provider=` | estado, proveedores y modelos |
| `PUT /api/providers/:id`, `DELETE`, `POST /api/providers/:id/test` | alta/baja/edicion y prueba |
| `GET/PUT /api/settings` | provider/model activos y límites (`maxRounds`/`maxTokens`/`maxDurationMs`) |
| `GET/POST /api/sessions`, `GET/DELETE /api/sessions/:id` | sesiones + mensajes (`POST` acepta `cwd`) |
| `POST /api/sessions/:id/truncate` | borra desde `fromId` (editar/regenerar/borrar en la consola) |
| `GET /api/search?q=` | busca en titulos de sesion y contenido de mensajes (para la command palette) |
| `GET /api/folders` / `POST /api/folders` | navegador y creacion de carpetas (solo loopback) |
| `GET /api/files`, `GET /api/files/content` | explorador de archivos del workspace (solo lectura) |
| `GET /api/git/status`, `GET /api/git/diff?path=&staged=` | estado del arbol git y diff por archivo (solo loopback, solo lectura) |
| `POST /api/shell` | comando de shell directo en el workspace (comando `!` de la consola; solo loopback) |
| `POST /api/procs/kill` | mata el proceso que escucha en un puerto (`/kill <puerto>`; solo loopback) |
| `POST /api/chat` | **SSE**: `start`, `text`, `reasoning`, `usage`, `stall`, `retry`, `trim`, `tool_call`, `tool_result`, `agent_*`, `done`, `warning`, `error` |
| `POST /api/sessions/:id/stop` | cancela el run en curso de la sesion |
| `GET /api/sessions/:id/stream?from=` | **SSE** de reconexion: reproduce el run log y sigue en vivo (`resumed`, `idle`) |
| `GET /api/sessions/:id/agents` | subagentes del turno (estado + resumen) |
| `GET /api/sessions/:id/tool-result?callId=` | resultado completo de un tool-call persistido |
| `POST /api/eval`, `GET /api/runs`, `GET /api/runs/:id` | evaluacion (SSE) e historial |
| `GET /` | consola web (vanilla JS, sin build) |

- El chat usa `POST` + `fetch` con `ReadableStream` (no `EventSource`). El cliente
  parsea frames `event:`/`data:`/`id:`.
- **Ajustes y accesos de la consola**: el panel *ajustes* usa **pestañas**
  (Agente · Sesiones · MCP · Skills · Telegram · Límites) con ancho acotado; el
  bloque modo/proveedor/modelo/auto se comparte (se muda de slot) entre la
  pestaña Agente y el modal. El footer `#statusbar` abre ese modal al hacer
  click, y el input del chat muestra un menú de comandos `/` al escribir `/`
  (flechas + Enter; los comandos sin argumento se ejecutan al elegir). El
  indicador de "pensando/trabajando" vive en el footer (`#sb-activity`, solo la
  sesión activa), el medidor de contexto usa el **uso de la ultima ronda**
  (evento `usage`) y las acciones del mensaje (copiar/regenerar/editar/borrar) se
  agrupan en un menú `⋮`. La vista previa maximizada se mueve a `body` para
  cubrir toda la pantalla.
- **Entrada del chat**: si el agente esta trabajando, lo que se envia queda en
  una **cola** visible (`#chat-queue`) y se procesa solo al terminar el turno
  (`drainQueue`). `! comando` ejecuta un shell directo (`POST /api/shell`) sin
  pasar por el modelo; `/kill <puerto>` mata el proceso que escucha en el puerto.
- **Markdown y scroll**: `public/markdown.js` renderiza **tablas** (`|`, con
  alineación y escape de celdas) además del resto del Markdown; los paneles de
  chat muestran **saltos de scroll** flotantes (`#scroll-nav`, `scheduleScrollNav`
  con `requestAnimationFrame`) cuando hay contenido para desplazar.
- **Actividad de tools colapsable**: las tarjetas de tools de lectura
  (`read/list/glob/grep/fetch_url/git_*`) salen **colapsadas** (y `task`); al hacer
  click se despliega args + resultado. El SSE manda un `preview` (no el volcado
  completo): el resto se pide a `tool-result?callId=`. `renderStored` correlaciona
  los `role:'tool'` con sus `tool_calls` por `tool_call_id` para que el detalle
  sobreviva a un reload.
- **Runs durables** (`server/src/lib/runManager.js` + tabla `session_events`):
  desconectar el cliente **no cancela** el run (solo se cancela con `.../stop` o
  abortando entre tools). Cada evento se persiste con un cursor (`id`) y
  `GET /api/sessions/:id/stream?from=` lo reproduce. La consola reconecta sola y
  reconstruye el turno en curso (`attachRun`).
- **Subagentes** (`server/src/lib/tasks.js`): la tool `task` delega en un
  subagente con contexto y toolset propios (solo lectura por defecto, `plan`).
  Los eventos salen con `agentId` (`agent_start`, `text`/`tool_*` con `agentId`,
  `agent_end`) y la consola los anida en una tarjeta plegable; el resumen final
  llega como resultado de la tool. Config: `agents.maxRounds`.
- **Carpeta de trabajo por sesion**: cada sesion guarda su `cwd` y las tools se
  confinan a ese root (`createTools({ root: session.cwd })`).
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
  pide un resumen (`wrappedUp: true`) para no quedar sin respuesta. La consola ofrece
  el boton **Continuar** (`continuable` en el evento `done`); en TUI/Telegram se
  responde "continua". `maxRounds`/`maxTokens`/`maxDurationMs` se pueden fijar en
  `tamnora.json` o persistir desde `PUT /api/settings`.

### Canales de mensajeria

`server/src/lib/channels/` abstrae los canales (`stop`, `notify`) y hoy implementa
**Telegram** (`channels/telegram.js`, long polling). Soporta texto, imagenes y notas
de voz (transcripcion via `POST {baseUrl}/audio/transcriptions`, modelo
`telegram.transcribeModel`, default `whisper-1`). Las aprobaciones `ask` se piden
con **botones inline** y se resuelven contra `ctx.approvals`. Cuando un run de la
consola pertenece a una sesion vinculada a un chat (setting
`telegram:session:<id>`), el canal recibe `notify` (fin, error, subagente, permiso).
Sumar otro proveedor es implementar la misma interfaz en `channels/`.

## MCP

El protocolo MCP (JSON-RPC 2.0) en el core (`harness/packages/core/src/mcp/`) soporta
HTTP y stdio. `connectMcpServer` elige el transporte (`mcpTransport`): `{ "url": ... }`
→ HTTP; `{ "command": ..., "args": [...] }` (o `"type": "stdio"`) → proceso hijo.

```jsonc
// tamnora.json -> mcp[]   (las rutas son relativas al cwd = raiz del repo)
{ "id": "echo", "name": "Echo", "type": "stdio", "command": "node", "args": ["harness/scripts/mcp-echo-server.mjs"], "enabled": true }
// credenciales por env (nunca por parametros): MYSQL_PASSWORD = "env:MYSQL_PASSWORD"
{ "id": "db", "type": "stdio", "command": "node", "args": ["db-mcp.mjs"], "env": { "MYSQL_PASSWORD": "env:MYSQL_PASSWORD" } }
```

- **Entorno confinado**: los MCP stdio **no heredan `process.env`**. Reciben solo un
  baseline seguro (`PATH`, `HOME`, `TEMP`, ...) mas el `env` declarado, resuelto con
  `env:VAR` (`core/src/config/secrets.js`). Para un MCP de confianza que necesite el
  entorno completo, `"inheritEnv": true`. Las credenciales se pasan por `env`, no en
  los argumentos de cada llamada.
- **Redaccion**: los resultados MCP pasan por `redactSecrets` (`core/src/redact.js`),
  que tapa valores de variables sensibles y patrones de tokens (`npm_…`, `sk-…`,
  `ghp_…`, ...). `/api/mcp` devuelve el `env` **enmascarado** (`maskEnv`).
- Las tools se exponen como `mcp__<servidor>__<tool>` (sanitizado, max. 64 chars) y se
  combinan con las locales en `createTools({ mcp })`.
- **Recursos y prompts**: al conectar, si el server los anuncia se listan y se
  exponen como tools sinteticas `list_resources` / `read_resource` / `list_prompts`
  / `get_prompt`. `notifications/tools/list_changed` marca la lista como vieja y
  se refresca con `refreshTools()`. Las sesiones stdio se **reconectan** solas una
  vez si el proceso murio. `tamnora mcp [--json]` y `/api/mcp?connect=1` los muestran.
- En Windows, comandos "pelados" (`npx`, `uvx`) se lanzan con shell; rutas absolutas sin
  shell (`server.shell` lo fuerza).
- **Webs con JavaScript/Cloudflare**: `fetch_url` es un GET crudo y no las puede leer.
  Para eso, registrar un MCP de navegador headless (Playwright) desde Ajustes → MCP o
  con `install_mcp` (`npx -y @playwright/mcp@latest`); ver `harness/tamnora.example.json`
  (entrada `playwright`, deshabilitada por default). Para el catalogo de MCP, usar el
  registro oficial (`list_mcp`/`install_mcp`), no scrapear `mcpservers.org`.

## Convenciones de codigo

- JavaScript/JSX puro (sin TypeScript), ESM, comillas simples.
- **Dependencias**: el runtime usa **solo modulos de Node**. Agregar una dependencia es
  una decision de producto: justificarla y evitar hacerlo salvo que aporte un salto claro.
- No agregar comentarios salvo que aporten contexto no obvio.
- Mantener la logica de negocio fuera de las capas de UI.

## Entorno

- Variables de entorno del harness se acceden con `envValue`/`getEnv` (`core/src/env.js`).
- Las API keys nunca se hardcodean ni se commitean; van en `.tamnora/` o via `env:VAR`.

## Estado y persistencia

- Estado en la base global de la casa (SQLite), fuera del repo.
- No introducir librerias de estado global.

## Git

- Mensajes de commit en espanol, con prefijos tipo `feat:`/`fix:`.
- No commitear, hacer push ni abrir PRs salvo que se pida explicitamente.
- Nunca commitear `.tamnora/`, `tamnora.json`, `.env*`, `.npmrc`, `*.db`.

## Release y mantenimiento

- `tamnora update [--check|--yes]`: compara con npm e instala la ultima version.
- `tamnora autostart install|remove`: arranque automatico del server (Acceso
  directo+VBS en Windows, LaunchAgent en macOS, systemd user en Linux).
- Release (solo el dueno): `npm run release -- <patch|minor|major|prerelease|X.Y.Z>`
  (`scripts/release.mjs`). Actualiza `package.json` + `CHANGELOG.md`, commitea
  `chore(release): vX.Y.Z`, taggea, hace push y publica en npm. `--dry-run`,
  `--tag`, `--notes`, `--preid`, `--yes`, `--skip-tests`, `--no-push`.
