# AGENTS.md

## Descripcion del proyecto

**Tamnora Harness**: un harness local para IAs, CLI-first (estilo opencode), en
**Node puro**. El engine vive en `harness/packages/core` y el CLI en
`harness/packages/cli`; el server HTTP y la consola web en `harness/packages/server`.

- `core/` — engine Node: agente, providers, tools, MCP, config, storage (SQLite).
- `cli/` — bin `tamnora` (run | mcp | serve | init | config | REPL).
- `server/` — HTTP + SSE sin dependencias + consola web (`public/`).
- Acceso remoto: `tamnora bridge` usa **tailscale** (`tailscale serve`; entra por
  loopback, asi que los guards locales siguen confiando) y muestra un QR
  (`lib/qr.js`). No hay tuneles publicos.

El chat SPA (Tamnora Chat) es **otro repositorio** (`tamnora-chat`); no hay codigo
compartido con este.

La raiz del repo es el paquete publicable `@danieltmn/tamnora` (ver `package.json`).

## Comandos

Usar **pnpm** (hay `pnpm-lock.yaml`; no usar npm ni yarn para desarrollar). Todo se
corre **desde la raiz**:

```bash
pnpm tamnora <cmd>  # CLI del harness (run | mcp | serve | init | config | REPL · sin args = REPL)
pnpm serve          # consola web del harness en localhost
pnpm mock           # proveedor local de prueba (OpenAI-compatible + Ollama)
pnpm canary         # prueba los servicios vivos (TTS de Edge, STT de Google) contra la red real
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
    core/          # @tamnora/core — engine Node: agent, providers, tools, mcp, config, storage (SQLite)
    cli/           # @tamnora/cli — bin `tamnora` (run | mcp | serve | init | REPL)
    server/        # @tamnora/server — HTTP + SSE sin dependencias + consola web (public/)
  scripts/
    mock-provider.mjs     # proveedor local de prueba (OpenAI-compatible + Ollama)
    mcp-echo-server.mjs   # servidor MCP stdio de demo (tools `echo` y `add`)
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
pnpm tamnora                      # REPL de linea en la terminal
pnpm tamnora repl                 # idem (alias explicito)
pnpm tamnora run "hola" --provider openrouter --model <id>
pnpm tamnora init                 # crea tamnora.json
```

- Config en `tamnora.json` (ver `harness/tamnora.example.json`) + instrucciones desde `AGENTS.md`.
- Estado en la base global de la casa (SQLite via `node:sqlite`, sin dependencias nativas).

- **Aviso de instrucciones** (`core/src/config/instructions.js`):
  `inspectInstructions(cwd, files, { warn })` mide cada archivo y el total en
  bytes/tokens; `instructionLevel` combina un umbral absoluto (`instructionsWarn`
  en `tamnora.json`: `tokens` 8k, `hardTokens` 16k) con el **porcentaje de la
  ventana** del modelo cuando se conoce (`contextPercent`, default 10). No
  recorta: avisa en `tamnora doctor` (línea `AVISO`), al arrancar `run`/`repl`
  (stderr), en el log del server, en `GET /api/health` (`instructions`) y con un
  toast único en la consola (dedupe por bytes+tokens). Es la señal que faltaba
  cuando otro runtime recorta `AGENTS.md` en silencio.

- **Auditoría y corte** (`core/src/config/instructionAudit.js` + `GET /api/instructions`):
  `auditInstructions(text)` parte el archivo por `##` (salteando los títulos de
  los bloques de código) y devuelve bytes/tokens por sección, el **árbol de
  títulos** (cada uno con el peso de su subárbol y si es hoja), títulos repetidos
  y bloques. La consola la usa en `/evaluar-agents`: mide, muestra las **hojas**
  más pesadas (un `##` que contiene todo el archivo no dice dónde cortar) y
  recién ahí el modelo arma el plan (índice corto en `AGENTS.md`, detalle en
  `docs/`, reglas por path en `.tamnora/rules/*.md`). No escribe hasta que se le
  da el OK; `/evaluar-agents aplicar` salta el plan y ejecuta el corte.
  `/instrucciones` (alias `/init`) es el comando que crea/actualiza `AGENTS.md`.

### REPL de terminal

`harness/packages/cli/src/commands/repl.js` es la unica entrada interactiva por
terminal: **no** usa pantalla completa ni modo raw, va linea por linea con el
prompt `tamnora> ` (readline, historial de 200).

- Conserva el historial de la conversacion entre mensajes y lo persiste en la
  sesion de SQLite (una sesion `REPL` por corrida).
- Permisos `ask`: los pregunta en la misma linea con `[y/N]` (`onAsk`).
- Comandos: `/model` `/provider` `/system` `/estricto` `/esfuerzo` `/clear` `/session` `/exit`
  (alias `/quit`, `/effort`).
- Flags: `--provider`, `--model`, `--dir`, `--mode`, `--max-steps`, `--tools`,
  `--no-tools`, `--strict`, `--no-strict`, `--effort`, `-y/--yes`, `-h/--help`.
- **`--mode agent|autonomo|plan|voice`** (default: `settings.activeMode`): recorta
  las tools con `toolset.setEnabled(enabledFor(mode), { readOnly, writeExtensions })`
  y suma el `systemPrompt` del modo al prompt. Plan queda sin `write`/`bash`; Voz
  mantiene `write`/`edit` pero **solo `.md`/`.json`** (`writeExtensions` viaja hasta
  `createTools`, donde se aplica aunque el permiso sea `allow`); el modo se fija al
  arrancar y no cambia en caliente: no hay `/modo` en el REPL.
- No hay diff lado a lado ni cola de mensajes: mientras el turno corre, lo que se
  escribe se descarta.

### Proveedores y ajustes

Los proveedores y la seleccion activa viven en **SQLite** (tablas `providers` y
`settings`), fuera de `tamnora.json` (secretos en `.tamnora/`, gitignored).

- `composeProviderSettings({ providerId, stored, config, customProviders })` (en
  `config/providers.js`) mezcla el registro guardado sobre `tamnora.json`.
- El CLI (`run`/`repl`) y el server resuelven con `resolveCliProvider` /
  `ctx.providerSettings`: **provider y modelo activos** salen de `settings`, con
  fallback a `config.provider`/`config.model`.
- API keys: se guardan por proveedor (`apiKey: "env:VAR"` soportado) y se devuelven
  **enmascaradas** al cliente (`apiKeyHint`).
- **Capacidades por modelo** (`core/src/providers/capabilities.js`): cada modelo
  trae `capabilities` (`vision`, `image`, `video`, `tts`, `stt`, `tools`,
  `reasoning`), híbrido entre las modalidades que reporta el proveedor (las de
  OpenRouter) y un mapa heurístico por familia de id para los que no reportan
  nada. El picker de modelos las muestra como chips y se **busca por ellas**; el
  pill del modelo las lista en el tooltip. Y las tools las usan para resolver
  con **el mismo modelo del chat**: `generate_image` genera con el modelo activo
  si tiene salida de imagen (y la voz con `POST /audio/speech` si el modelo
  habla, ver *Voz*). El modal de proveedores **autocompleta el base URL** desde
  el preset conocido (`data-autofill` no pisa lo que escriba el usuario), y el
  `baseUrl` se **normaliza** (`apiRoot` en `providers/utils.js`): si el usuario
  pega la URL completa del endpoint (`…/v1/chat/completions`) se recorta el
  sufijo y no se arman rutas duplicadas (aplica a providers, imagen, TTS y
  transcripción).
- **Catálogo y selección de modelos**: el campo `modelos` de un proveedor (lista
  manual) **suma** al catálogo del API (sin duplicar ids; es el catálogo entero
  solo cuando el API no lista o falla) y no limita lo que se puede elegir. La
  selección visible vive en `visibleModels` del proveedor (vacía = mostrar todo);
  el picker **elegir modelos** tiene vistas `todos | gratis | seleccionados` más
  las acciones `marcar todo`/`vaciar`, y `GET /api/models` devuelve `models` (el
  catálogo completo, para buscar) y `visibleModels` (la selección).
- **Alcance estricto** (`strictScope` en `settings`): un toggle **global y combinable**
  con cualquier modo. Cuando esta activo, `scopeDirective(true)` (`core/src/agent/scope.js`)
  agrega al system prompt una directiva para hacer **solo lo pedido** (sin refactors,
  mejoras ni cambios fuera del pedido; preguntar antes de ir mas alla). Se inyecta por
  `scopeText` en `createPromptBuilder` (server) y en `buildSystemPrompt` (CLI), asi que
  aplica a consola, Telegram, subagentes, `run` y `repl`. Se prende desde la pestaña
  Agente de la consola, `--strict`/`--no-strict` (run/repl), `/estricto` (repl y
  Telegram) y `PUT /api/settings`.

### Tools locales

Tools confinadas al **workspace** (`harness/packages/core/src/tools/`), con guarda
de rutas (`resolveInRoot`: lexica **y** sobre `fs.realpath`, asi un symlink del
workspace no puede apuntar afuera) y permisos:

| Tool | Que hace |
|---|---|
| `read` / `list` / `glob` / `grep` | explorar y leer el workspace |
| `write` / `edit` | crear/sobrescribir y reemplazo exacto (`replaceAll` opcional); devuelven un **diff** (`tools/diff.js`) que la consola colorea |
| `bash` | comando en el root del workspace (timeout, cap de output) |
| `fetch_url` | GET http(s) y devuelve el contenido (HTML→texto); bloquea hosts privados **y revalida en cada redirect** (IPv4/IPv6, CGNAT); `raw` para el cuerpo crudo |
| `speak` | pedir leer un texto en voz alta (resumen en audio): la consola lo reproduce y Telegram lo manda como nota de voz (`allow`) |
| `screenshot` | captura PNG de una URL con el navegador headless (ejecuta JS), con guarda de host también en redirects; con `name` la guarda además en el workspace con ese nombre; devuelve tambien los errores de consola (`allow`) |
| `console_errors` | abre una URL con el navegador headless (con guarda de host) y devuelve los mensajes/errores de consola (`allow`) |
| `preview_url` | pedir abrir una URL en el panel de vista previa de la consola (entrega por cliente, como `speak`; `allow`) |
| `ask_user` | pedir al usuario un **formulario** interactivo (preguntas con `text`/`textarea`/`select`/`confirm`); la consola lo renderiza y el submit devuelve las respuestas al modelo (`allow`) |
| `offer_choices` | ofrecer opciones como **botones** tappables; al tocar una se manda como mensaje del usuario (entrega por cliente; `allow`) |
| `show_plan` | mostrar un **checklist** (plan/tareas con estado `pending`/`active`/`done`); solo lectura, se reemite para actualizar (`allow`) |
| `show_chart` | mostrar un **gráfico de datos** (barras / líneas / torta) como SVG en el chat (`labels` + `series`); solo lectura, se reemite para actualizar (`allow`) |
| `generate_image` | generar una **imagen** desde un prompt con **el mismo modelo del chat** si tiene salida de imagen (endpoint `/images/generations` o respuesta de chat con parte de imagen); si no, cae al ajuste `app.json` → `imageGen` (con su propio modelo, clasificado igual) y en último término al default del proveedor (OpenRouter → `google/gemini-2.5-flash-image` por chat); se guarda en la casa y la consola la muestra inline; Telegram lo manda como foto (`ask`) |
| `git_status` / `git_diff` / `git_log` | estado, diff y log (solo lectura, `allow`) |
| `git_commit` | `add` opcional + `commit`; **no** hace push (`ask`) |
| `memory` | memoria durable del proyecto (`.tamnora/memory/`): `read` / `write` / `search` / `list`; `write` = `ask` |

- Permisos en `tamnora.json` → `permissions`: `allow` \| `ask` \| `deny` (por tool o
  mapa de patrones para `bash`). Default: lectura `allow`, escritura/bash `ask`.
- En headless, `ask` se **deniega** salvo `--yes`. En el REPL, `ask` pregunta por consola.
- **Endurecimiento de `bash`** (`tools/permissions.js` + `redact.js`): el piso de
  seguridad `bashGuard(command)` no se puede saltear ni con `bash: "allow"` ni con
  `--yes`: comandos catastroficos (`rm -rf /`/`~`, fork bomb, `mkfs`, `dd of=/dev/`,
  formatear/borrar una unidad) quedan `deny`, y los irreversibles (`rm -rf *`/`.`,
  `git push --force`, `git reset --hard`, `git clean -f`) al menos `ask`. El tier
  `ask` del piso **nunca se autoaprueba** (`--yes`, `body.yes` o auto-approve de
  sesion): sin UI que pregunte (`onAsk`) queda denegado. La deteccion de `rm` es
  tolerante a la grafia de los flags (`rm -r -f /`, `rm --recursive --force /` son
  lo mismo que `rm -rf /`). Ademas el
  shell **no hereda el entorno completo**: `scrubEnv` quita las variables con nombre
  de credencial (`*_API_KEY`, `*_TOKEN`, `*PASSWORD`, ...) antes de `spawn`, asi que
  `env`/`printenv` no filtran las claves del proceso (conserva `PATH`/`HOME`/
  `SSH_AUTH_SOCK`). Mismo scrub en los `git` locales.
- `--tools read,list,grep` limita las tools; `--no-tools` las desactiva.

### Modos de agente

`core/src/agent/modes.js` define los modos (lista blanca `tools` + `systemPrompt`):

| Modo | Que permite |
|---|---|
| `agent` (Build) | todo el toolset; `mode.tools` es `null` (sin limite) |
| `autonomo` (Autónomo) | igual que `agent`, pero el turno corre **contra un objetivo verificable** (ver *Agente por objetivo*): si el pedido no trae criterio de aceptación, el prompt le pide al modelo que lo pregunte con `ask_user` |
| `plan` (Plan) | solo lectura: investiga y propone, sin modificar nada |
| `voice` (Voz) | como `plan`, **mas `write`/`edit` pero solo `.md` y `.json`** |

- `resolveMode(id)` cae a `agent` si el `id` no existe. El modo activo viaja en
  `settings.activeMode` y en `meta.mode` de cada sesion; `POST /api/chat` lo toma
  del cuerpo, si no de la sesion, si no del default (`routes/chat.js`).
- **Restriccion por extension** (`tools/registry.js`): un modo puede declarar
  `writeExtensions` (p.ej. `['.md', '.json']`). Si esta definido, `write`/`edit`
  sobre un path con otra extension (o sin extension) se rechazan con
  `Error: en este modo solo se permite crear o editar .md / .json.`, **aunque** el
  permiso del usuario sea `allow`. Sin `writeExtensions`, el modo no restringe.
- Se propaga a todos los canales que arman tools: chat HTTP, subagentes
  (`lib/tasks.js`), scheduler (`lib/scheduler.js`) y `run`/`repl` del CLI.
- **El subagente (`task`) nunca amplia el modo del padre** (`clampMode` en
  `lib/tasks.js`): aunque el modelo pida `mode: 'agent'`, sus tools se
  intersectan con las del modo padre y hereda su `writeExtensions`. Plan no
  puede delegar en un agente con escritura, ni Voz saltar su restriccion.
- En la consola el modo se elige en el pill del composer (Read Only / Workspace
  Write / Full access / **Autónomo** / **Voz**) o en Ajustes → Agente; `/api/modes`
  lista los modos para el `<select>` de Ajustes. El **pill es HTML fijo**
  (`index.html`): un modo nuevo necesita además su ítem `data-kind` y una rama en
  `renderModePill` (`public/chrome.js`), no aparece solo. **En móvil** (`isMobile`,
  `max-width: 820px`) el pill no abre su menú: abre el modal (`openSettingsModal`),
  que ya tiene el `<select>`, así el editor queda en un solo lugar (en escritorio
  sigue el menú del composer).

### Esfuerzo de razonamiento

Un vocabulario comun (`off | low | medium | high | max`; vacio = `auto`/default)
que cada adaptador traduce al parametro de su proveedor
(`core/src/providers/reasoning.js`). `normalizeEffort` acepta alias (`none` →
`off`, `minimal` → `low`, `xhigh`/`ultra` → `max`).

- **Precedencia**: cuerpo de `POST /api/chat` > `meta.effort` de la sesion >
  setting global `activeEffort` > `config.effort`.
- **Mapeo por proveedor** (propiedad `reasoning` del adaptador): `deepseek` →
  `reasoning_effort` + `thinking.type`; `openai` → `reasoning_effort` (`max` se
  recorta a `high`); OpenRouter/Gemini/xAI → `reasoning_effort`; Ollama →
  `think`; el adaptador generico de OpenAI-compatible y los proveedores custom
  quedan en `none` (no mandan el parametro, asi un modelo sin razonamiento no
  rompe con un 400).
- Se elige desde el pill `#effort-pill` del composer, el select de **Ajustes →
  Agente**, `PUT /api/settings { effort }` (default global), `PUT
  /api/sessions/:id` (por sesion), y en el CLI con `--effort` y `/esfuerzo`
  (REPL); el header del REPL muestra el nivel activo. En **móvil** el pill abre el
  modal en vez de su menú, igual que el de modo.
- `runAgent` lo reenvia a `streamChat` y a la ronda final. Los subagentes usan su
  propio `effort` (si no declaran uno, heredan el del run).

### UI interactiva (formularios)

El harness es CLI-first, pero la consola puede responder con **UI interactiva**
(estilo *Intelligent UI*): el modelo no numera preguntas en el texto, llama
`ask_user` y el cliente renderiza un formulario.

- **Tool `ask_user`** (`core/src/tools/executors.js`): acepta `questions[]`
  (`id`, `label`, `type` `text|textarea|select|confirm`, `options`, `placeholder`,
  `required`) y `title`. La entrega es del **cliente**: aca se normaliza y se
  espera la respuesta por `onQuestion` (igual que `speak`/`preview_url`).
- **Broker** (`server/src/lib/questions.js`): `ctx.questions.ask(id, meta)` se
  resuelve con el submit; el chat emite `question` (con `askId`, `title`,
  `questions`) y `question_answered`, y la consola responde con
  `POST /api/questions/:askId { answers }`. Los pendientes se listan en
  `GET /api/questions`, en `/api/sessions/:id` y (resumidos) en `/api/state`.
- **Ciclo de vida**: igual que los permisos `ask`: para parar el run
  (`/api/sessions/:id/stop` o interrumpir) se cancelan con
  `questions.cancelForSession`; al cerrar el server, `cancelAll()`.
- **Canales**: la **consola** renderiza el formulario y lo restaura al recargar
  (no se reconstruye de mensajes). En Telegram/CLI/scheduler no hay formulario:
  el executor devuelve un texto que le pide al modelo preguntar en prosa.
- **Modo plan**: `ask_user` esta entre las tools de solo lectura (no modifica
  nada), asi que el agente puede preguntar tambien en Plan.
- **Botones de opcion** (`offer_choices`): a diferencia de `ask_user`, **no pausa**
  el run: la consola dibuja los botones y, al tocar uno, lo manda como **mensaje
  del usuario** (siguiente turno). Sirve para bifurcaciones rapidas (A/B/C). Se
  reconstruye al recargar desde el `tool_call` persistido.
- **Checklist/plan** (`show_plan`): tarjeta con pasos y estado
  (`pending`/`active`/`done`); es **solo lectura** (no rastrea estado: el modelo
  la reemite para actualizar). Se reconstruye al recargar desde el `tool_call`.

### Navegador headless

`core/src/browser/` maneja el Chrome/Edge/Chromium del sistema por el protocolo
DevTools (CDP) sobre el **WebSocket global de Node 22+** (sin dependencias,
`findBrowserPath`; `TAMNORA_BROWSER` forca la ruta). `fetch_url` es un GET crudo y
no ejecuta JS; esto cubre las webs con JavaScript.

- `screenshot` guarda el PNG en la casa (`screenshots/`), devuelve los errores de
  consola vistos al cargar y adjunta `meta.screenshot` (`name`, `url`, `width`,
  `height`). Con el parámetro `name` lo guarda además **en el workspace** con ese
  nombre (`meta.screenshot.path`), para que quede en la carpeta del proyecto.
  La consola lo muestra inline (`GET /api/screenshots/:name` o
  `GET /api/files/raw` si vive en el workspace) y Telegram lo manda como foto
  (`sendPhoto`).
- `console_errors` recolecta `Runtime.consoleAPICalled`, `Runtime.exceptionThrown`
  y `Log.entryAdded` (nivel error/warning) y los devuelve como texto.
- Un executor puede devolver `{ content, meta }`: `normalizeToolOutput`
  (`agent/runAgent.js`) separa el texto que ve el modelo del `meta` que viaja en el
  evento `tool_result` (y se persiste en el run log). El contenido sigue siendo texto.
- `preview_url` es solo del cliente: la consola abre la URL en la pestaña preview.
  Si la consola corre en **otro dispositivo** y la URL es `127.0.0.1:puerto`, la
  consola la traduce a acceso remoto (tailscale) antes de cargarla.

### Servidor y consola web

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

| Endpoint | Que hace |
|---|---|
| `GET /api/health`, `GET /api/providers`, `GET /api/models?provider=` | estado, proveedores y modelos |
| `PUT /api/providers/:id`, `DELETE`, `POST /api/providers/:id/test` | alta/baja/edicion y prueba |
| `GET/PUT /api/settings` | provider/model activos, límites (`maxRounds`/`maxTokens`/`maxDurationMs`/`maxOutputTokens`), `promptCaching` y la **política de permisos** por tool (`permissions`) |
| `GET /api/auth/me`, `POST /api/auth/login`, `POST /api/auth/logout` | sesión de la consola (cookie firmada; `/api/auth/me` la consulta) |
| `GET/POST /api/sessions`, `GET/DELETE /api/sessions/:id` | sesiones + mensajes (`POST` acepta `cwd`). `GET .../:id?limit=&before=` pagina el historial (`hasMore` + `oldestCursor`); sin `limit` devuelve todo |
| `POST /api/sessions/:id/note` | agrega una nota al historial como mensaje `user` **sin** correr el modelo (la salida de `!` se agrega al chat con esto; `409` si hay un run en curso) |
| `POST /api/sessions/:id/truncate` | borra desde `fromId` (editar/regenerar/borrar en la consola) |
| `POST /api/sessions/:id/summary` | resumen en texto **sin** tocar el historial (`/resumen`; `/audioresumen` lo reproduce) |
| `POST /api/sessions/:id/compact` | resumen + borra el historial y lo guarda como `summary` de la sesion |
| `GET /api/sessions/:id/checkpoints`, `POST /api/sessions/:id/rewind` | turnos con checkpoint y deshacer (restaura archivos + trunca) |
| `DELETE /api/sessions/:id/messages` | limpia el historial de la sesión (guarda un resumen antes) |
| `GET /api/projects`, `DELETE /api/projects?cwd=` | proyectos recientes y borrado de todas las sesiones de uno |
| `GET/POST /api/schedules`, `PUT/DELETE /api/schedules/:id`, `POST /api/schedules/:id/toggle`, `POST /api/schedules/:id/run` | tareas programadas (CRUD + on/off + correr ahora) |
| `GET/PUT /api/memory`, `GET/PUT/DELETE /api/memory/:name` | memoria durable del proyecto (índice + un tema por archivo) |
| `GET/POST /api/skills`, `GET/PUT/DELETE /api/skills/:id`, `POST /api/skills/:id/toggle`, `POST /api/skills/import` | skills (CRUD, on/off, importar por ref/URL de skills.sh; `?cwd=` acota al proyecto) |
| `POST /api/autoskill` | corre el CLI oficial `npx autoskills` en la carpeta de la sesión: sin `yes` va con `--dry-run` y devuelve lo que instalaría (`?cwd=` acota) |
| `GET /api/agents`, `GET/PUT/DELETE /api/agents/:id`, `POST /api/agents/:id/toggle` | subagentes (CRUD, on/off; `AGENT.md` en la casa o en `.tamnora/agents`; `?cwd=` acota al proyecto) |
| `GET /api/mcp`, `PUT/DELETE /api/mcp/servers/:id`, `POST /api/mcp/reload` | servidores MCP guardados (editar/borrar y recargar; `?cwd=` acota a los que aplican a esa carpeta) |
| `GET /api/hooks`, `GET /api/plugins`, `POST /api/hooks/reload`, `POST /api/plugins/reload` | hooks y plugins locales cargados (solo lectura) y recarga en caliente |
| `GET /api/search?q=` | busca en titulos de sesion y contenido de mensajes (para la command palette) |
| `GET /api/folders` / `POST /api/folders` | navegador y creacion de carpetas (solo loopback) |
| `GET /api/files`, `GET /api/files/dirs`, `GET /api/files/content`, `GET /api/files/raw` | explorador del workspace: listado, **árbol de carpetas** (para `/static-server`), preview de texto y archivo en crudo (imágenes y svg inline, con CSP propia; `download=1` para bajar cualquier tipo) |
| `POST /api/files/create`, `PUT /api/files/content`, `POST /api/files/rename`, `DELETE /api/files`, `POST /api/files/upload` | CRUD del explorador: crear, editar, renombrar, eliminar y subir (base64); confinado al workspace, protege `.git`/`.tamnora` (solo loopback) |
| `POST /api/files/preview` | prepara la vista previa de un archivo (arranca el dev server si hace falta; solo loopback) |
| `GET /api/instructions?cwd=&context=` | mide `AGENTS.md` (bytes, tokens, % de la ventana) y lo parte por secciones para `/evaluar-agents`; lista las reglas por path (solo lectura) |
| `GET /api/screenshots/:name` | captura PNG del tool `screenshot` (vive en la casa, no en el workspace) |
| `GET /api/git/status`, `GET /api/git/diff?path=&staged=` | estado del arbol git y diff por archivo (solo loopback, solo lectura) |
| `POST /api/shell` | comando de shell directo en el workspace (comando `!` de la consola; solo loopback) |
| `GET /api/procs`, `GET /api/procs/detect?cwd=`, `GET /api/procs/config?cwd=`, `PUT /api/procs/config`, `POST /api/procs/start`, `DELETE /api/procs/:id`, `GET /api/procs/:id/logs`, `POST /api/procs/:id/stop` | pestaña **procs**: procesos de dev declarados (ejecución con allowlist), su estado, la config del proyecto y quitar de la lista los detenidos |
| `POST /api/static-server` | sirve una carpeta del proyecto con Node (incluido), Python, Python 3 o PHP; elige puerto (8000 → 8080) y deja el proceso en **procs** (solo loopback) |
| `GET /api/ports/:port`, `POST /api/ports/kill` | estado de un puerto y matar su proceso (`/port`, `/portkill`; solo loopback) |
| `POST /api/chat` | **SSE**: `start`, `text`, `reasoning`, `usage`, `stall`, `retry`, `trim`, `tool_call`, `tool_result`, `verify`, `objective`, `agent_*`, `done`, `warning`, `error` (los de progreso llevan `say`: la frase hablada); con `interrupt: true` cancela el run en curso y espera a que termine antes de arrancar el nuevo; con `objective` corre el **agente por objetivo** (ver más abajo) |
| `POST /api/sessions/:id/stop` | cancela el run en curso de la sesion |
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
| `GET /api/channels`, `PUT /api/channels/telegram`, `POST /api/channels/telegram/test` | canales de mensajería (estado, ajustes de Telegram y prueba del token) |
| `GET /api/update` / `POST /api/update` | version nueva (cache) y actualizar con un click (`POST` solo loopback, reinicia el server) |
| `POST /api/server/restart` | reiniciar el server (`/server-reload`; script detached que lo relanza con el mismo comando; solo loopback) |
| `POST /api/bridge/reload` | abrir o reiniciar el puente de tailscale y devolver su URL (`/bridgereload`; solo loopback) |
| `GET /` | consola web (vanilla JS, sin build) |

- El chat usa `POST` + `fetch` con `ReadableStream` (no `EventSource`). El cliente
  parsea frames `event:`/`data:`/`id:`.
- **Ajustes y accesos de la consola**: el panel *ajustes* usa una **navegación
  agrupada** (Trabajo · Contexto · Voz y canales · Interfaz) con **buscador**
  (Enter abre el primer resultado, Escape lo limpia) en vez de 13 pestañas
  seguidas; en móvil son dos pantallas (lista → detalle, con *volver*). El mapa
  de secciones/grupos vive en `public/settingsNav.js` (puro, testeado por
  `test/settingsNav.test.js`, que lo cruza contra `index.html`) y lo comparten el
  panel y la **palette** (Ctrl+K lista las secciones de ajustes y salta directo).
  Los 13 paneles conservan su `data-panel`, así `activateAjustesPanel` sigue
  sirviendo de API. El bloque modo/proveedor/modelo/auto se comparte (se muda de
  slot) entre la pestaña Agente y el modal. El footer `#statusbar` abre ese modal
  al hacer click, y el input del chat muestra un menú de comandos `/` al escribir
  `/` (flechas + Enter; los comandos sin argumento se ejecutan al elegir) y un menú
  de **subagentes** `@` al escribir `@` al principio del mensaje (solo los
  habilitados; filtra por id, nombre o descripción y lo elige con flechas + Enter).
  El
  indicador de "pensando/trabajando" vive en el footer (`#sb-activity`, solo la
  sesión activa), el medidor de contexto usa el **uso de la ultima ronda**
  (evento `usage`) y las acciones del mensaje (copiar/regenerar/editar/borrar) se
  agrupan en un menú `⋮`. La vista previa maximizada se mueve a `body` para
  cubrir toda la pantalla. El mensaje del usuario es una **card** con el tinte
  suave del acento (`background: var(--mine-soft)`, esquinas redondeadas) además
  del borde izquierdo, así se distingue de los mensajes del agente.
- **Comandos `/` y `!`**: al ejecutar un comando el input se **limpia de una**
  (algunos tardan: `compactar`, `resumir`), asi no queda el texto escrito mientras
  corren. `/compact` deja una **tarjeta** (`contexto compactado`) con el resumen en
  **markdown con secciones fijas** (`## Estado`, `## Decisiones`, `## Archivos y
  cambios`, `## Hallazgos`, `## Pendientes`). La instruccion vive en
  `COMPACT_INSTRUCTION` (`core/src/agent/compact.js`) y la comparte la
  auto-compactacion.
- **Entrada del chat**: si el agente esta trabajando, lo que se envia queda en
  una **cola** visible (`#chat-queue`) y se procesa solo al terminar el turno
  (`drainQueue`). Para cortarlo y mandar el mensaje **ya**, el boton de
  **interrumpir** (`#interrupt-btn`, ⚡; atajo Ctrl/Cmd+Enter) cancela el turno en
  curso y arranca el mensaje nuevo: el cliente espera a que el turno viejo se
  desenrolle (`whenIdle`) y manda `interrupt: true` en `POST /api/chat`, y el
  server (`ctx.runs.waitForIdle`) cancela el run y espera a que termine antes de
  aceptar el nuevo (sin esto chocaria con el 409). `! comando` ejecuta un shell
  directo (`POST /api/shell`) sin pasar por el modelo: abre la **consola** en un
  panel a la izquierda (historial, cwd, `copiar` y **agregar al chat**), asi el
  chat no se llena de salidas. “agregar al chat” guarda la salida como nota con
  `POST /api/sessions/:id/note` (mensaje `user`, sin correr el modelo);
  `/port <puerto>` dice si un puerto está activo y `/portkill <puerto>` mata el
  proceso que escucha en él. `/static-server` abre un formulario (runtime,
  carpeta del proyecto y puerto) y sirve esa carpeta con Node, Python o PHP;
  sugiere 8000 y, si está ocupado, 8080, y deja el proceso en **procs**.
  `/instrucciones` (alias `/init`) le pide al modelo analizar el proyecto y
  crear/actualizar `AGENTS.md`, corto y con punteros a `docs/` y reglas por path.
  `/evaluar-agents` mide las instrucciones, muestra las secciones más pesadas y
  arma un plan de corte (no escribe hasta el OK; `aplicar` lo ejecuta).
  `/server-reload` reinicia el servidor (la consola espera y se recarga sola) y
  `/bridgereload` abre o reinicia el puente remoto de tailscale.
- **Administración de archivos** (panel *estructura*): toolbar para **crear
  archivo/carpeta y subir**, menú `⋮` por carpeta (crear/subir adentro,
  renombrar, eliminar) y en el visor **editar/guardar, descargar, renombrar y
  eliminar**. Eliminar exige **escribir la palabra «eliminar»** para habilitar el
  botón (`showConfirm` con `confirmPhrase`; los nombres van con `showPrompt`).
  Cada archivo del árbol muestra un **icono por tipo** (`public/fileIcons.js`,
  puro y testeado): código, doc, config, datos/sqlite, imagen, comprimido, lock,
  media y pdf, con el color del tema. Los tres del día a día tienen glifo y color
  propios: **html** (`<>`, `--danger`), **js/jsx/ts/tsx** (llaves,
  `--warn`) y **css/scss/sass/less** (`#`, `--ok`, verde); el resto del código
  usa `--info` (azul), la configuración queda neutra (`--muted`) y las carpetas
  conservan el icono de carpeta.
  Las imágenes (incluido el svg, que además queda **editable** con su código a un
  click) se ven inline y contenidas (`GET /api/files/raw`); el resto solo se baja
  (`download=1`). Eliminar carpetas es recursivo, y el server protege
  `.git`/`.tamnora` y la raíz. El modal **maximizado** se ancla con `inset: 0` y
  la tarjeta mide `100%`, **no** `100vw`/`100dvh`: la consola aplica `zoom` al
  `<html>` según la escala de la apariencia, y los `vw`/`vh` se renderizaban
  multiplicados por ese zoom (el modal quedaba más ancho que la ventana y los
  botones de la derecha se salían). Lo cubre `test/fileModal.test.js` con zoom
  100 % y 125 %.
- **Markdown y scroll**: `public/markdown.js` renderiza **tablas** (`|`, con
  alineación y escape de celdas) e **imágenes inline** (`![alt](url)`: solo
  http(s), `data:image/...` y rutas propias `/api/screenshots/:name`,
  `capturas/<nombre>` (alias de la casa) y rutas relativas del workspace, que se
  sirven por `/api/files/raw` con el `cwd` de la sesión; todo lo demás queda como
  texto) además del resto del Markdown. Un **span de código que sea un archivo de
  imagen** (`captura-desktop.png`) se muestra como miniatura automática, con
  fallback a `<code>` si el archivo no existe (`enhanceImages`/`setMarkdown`, con
  `mdImageOpts(cwd)` en los callers);
  los paneles de chat muestran **saltos de scroll** flotantes (`#scroll-nav`,
  `scheduleScrollNav` con `requestAnimationFrame`) cuando hay contenido para
  desplazar.
- **URLs clickeables**: el renderer convierte las URLs sueltas (`http://`,
  `https://`, `www.`) en enlaces, **también dentro de un span de código**
  (`\`http://127.0.0.1:8000/x\``), con `target="_blank"` +
  `rel="noopener noreferrer"`: el click normal abre una pestaña nueva y el
  Ctrl/Cmd+click la abre en segundo plano (nativo del navegador). Solo
  `http(s)`: `javascript:`, `data:` y compañía nunca se vuelven enlace. Los
  mensajes del **usuario** (que van como texto plano) también se linkifican
  (`linkifyElement`, que arma nodos y nunca HTML).
- **Artefactos en el chat** (`public/artifacts.js`): un bloque de código `svg` o
  `html` se **renderiza en el mensaje**, sin archivo ni servidor: el SVG se
  muestra como `<img>` con una data URL (dentro de un `<img>` el SVG es inerte y
  su `<style>` no toca la consola) y el HTML va en un `<iframe sandbox>`
  (origen opaco, sin formularios ni navegación superior). El código original
  queda a mano en un `<details>` ("ver código") y hay un botón **abrir** que lo
  muestra en una pestaña nueva **dentro de un envoltorio con `<iframe sandbox>`**
  (`externalDocument`): abrir el HTML saneado como documento `blob:` heredaría el
  origen de la consola y una evasión del saneado por regex ya no estaría
  contenida. El saneado (`sanitizeSvg`) le saca scripts, `on*`,
  `foreignObject` y enlaces `javascript:`. Se dibuja cuando el mensaje ya está
  completo (`enhanceArtifacts` en el evento `done` y en el replay de la sesión),
  nunca durante el streaming, para no recargar el preview en cada fragmento.
  **Visor en modal** (`#viewer-modal`): todo bloque de código suma un botón
  **ampliar** en su barra (y cada artefacto un **ver**) que lo abre en grande con
  pestañas **código** (gutter + resaltado) y **vista previa** (el mismo iframe
  sandbox / `<img>` del mensaje, con ancho por dispositivo), más `copiar`,
  `descargar`, `abrir` en pestaña y **maximizar** a pantalla completa. El visor
  no inventa un camino nuevo: sanea igual que el artefacto y suelta el iframe al
  cerrar para que un audio o una animación no sigan corriendo escondidos.
- **Las imágenes de las tools se ven**: la imagen de `screenshot` /
  `generate_image` se inserta **fuera** de la tarjeta (que es un `<details>`
  colapsado: una imagen escondida ahí es una imagen que el usuario no ve).
- **Gráficos de datos**: la tool `show_chart` se dibuja como **SVG propio**
  (`public/chart.js`, puro y testeado: barras, líneas y torta con paleta fija y
  todo el texto escapado) en una tarjeta `.chart-card`; se reconstruye al
  recargar desde el `tool_call` persistido. La CSP permite imágenes remotas
  (`img-src` incluye `http:`/`https:`) para las imágenes del markdown.
- **Composer compacto en móvil** (`syncComposerCompact` en `public/chat.js`): en
  reposo (`is-compact`, `max-width: 820px`) quedan solo input, botón de **3 puntos**
  y enviar; se despliega al **escribir**, al adjuntar, con el turno en curso o con el
  botón de 3 puntos. El **foco no despliega**: el composer está anclado abajo, así
  que desplegarse empuja la fila del input ~119 px durante el mismo toque que le dio
  el foco, y el `click` cae en `#statusbar` o en `#model-pill` (los dos abren el
  modal) — se sentía como "tocar el input abre el modal". Lo cubre
  `test/composerTools.test.js`.
- **Módulos de la consola** (`public/`): `app.js` es solo el **entry** (imports +
  top-level wiring + `boot()`); la lógica vive en `core.js` (DOM/HTTP/`state`),
  `chrome.js`, `chat.js`, `cards.js` (tarjetas de tools/permisos/preguntas/plan),
  `chatFormat.js` (formato puro, testeado), `artifacts.js` (svg/html renderizados
  en el mensaje), `objective.js` (chip, formulario y tarjeta del objetivo),
  `agentsReport.js` (informe y prompt de `/evaluar-agents`, puro y testeado),
  `sessions.js`, `commands.js`,
  `voice.js`, `settings.js`, `settingsNav.js` (mapa de secciones de ajustes, puro),
  `explorer.js`, `staticServer.js` (formulario de `/static-server`) y `system.js`;
  `boot.js` (y `landing/boot.js`) aplican tema/fuentes
  antes del primer paint. `core.js` no importa de
  los demás (a través de él `$`, `api`, `setCsrfToken`); los ciclos restantes se
  cruzan solo dentro de funciones, nunca en tiempo de evaluación.
  `test/consoleModules.test.js` valida el grafo (cada import resuelve, y ningún
  ciclo se usa al cargar), `test/consoleSmoke.test.js` abre la consola en el
  navegador headless y exige cero errores de consola, y `test/consoleTabs.test.js`
  la recorre en **4 anchos** (1280/820/390/360): cada vista y panel se muestra,
  sin scroll horizontal, con la navegación de ajustes funcionando (buscador,
  Enter, Escape, volver, palette) y ningún control táctil bajo de 28 px.
- **Temas y CSS** (`public/styles.css`): **dos temas** (`light`/`dark`) que se
  pintan con uno de los **cuatro presets**: Papel y GitHub para claro, Oliva y
  Mocha para oscuro. Cada preset declara las mismas variables; la sintaxis usa
  `--tok-*` (ocho tokens) y el estado de grabación/manos libres `--live`.
  En Ajustes → **Apariencia** cada tema guarda su preset y hasta **tres colores
  editables** (`bg`/`text`/`accent`, `#rgb`/`#rrggbb`). Sin colores propios se
  usa el preset exacto; con alguno, `deriveCustomVars` (puro y testeado)
  reconstruye la paleta: las superficies (`--panel`/`--rail`/`--theirs`/`--solid`)
  conservan su alpha y el salto de luminosidad; texto y acento se usan tal como
  se eligen (con `ensureContrasts` corrigiendo solo la luminosidad si no llegan a
  los pisos WCAG); los secundarios y tintes se derivan del fondo; la sintaxis rota
  con el acento y los estados (`danger`/`ok`/`warn`/`info`/`live`) mantienen su
  tono, ajustados solo si el fondo nuevo les quita contraste. Así el fondo y los
  colores elegidos no desentonan con el resto.
  `boot.js` aplica las variables ya derivadas (`vars`) antes del primer paint.
  Las cachés viejas se migran solas (`theme: 'mocha'` → tema oscuro con preset
  Mocha; `bgLight`/`bgDark` → color del tema). El login (`landing/`) sigue
  rotando los cuatro presets con `nextPreset`.
  `test/themes.test.js` + `test/themeCss.js` verifican completitud de variables y
  que cada preset coincida con el CSS (`metaColor` y los tres colores editables),
  además de los **pisos de contraste WCAG** (texto principal 7:1, texto de UI y
  estados 4.5:1, sintaxis y `--live` 3:1) sobre el CSS real; los valores se
  ajustan conservando tono/saturación (HSL). El HTML de la consola no debe traer
  scripts/handlers inline (la CSP los
  bloquearía). Los estilos nuevos van con los bloques táctil
  (`min-height/min-width` 40 px, inputs a 16 px para que iOS no haga zoom) y
  `prefers-reduced-motion` (apaga pulsos y transiciones; los loaders de progreso
  quedan).
- **UX de la consola**: las acciones destructivas (deshacer, borrar mensajes,
  eliminar entidades, actualizar) usan el modal de confirmación accesible
  `showConfirm` (`core.js`, `<dialog>` con Escape y foco inicial), no
  `window.confirm`. Un `401` (cookie vencida) redirige al login (`/landing`) en
  vez de llenar la UI de toasts; los inputs tienen `aria-label`, el foco de
  teclado es visible (`:focus-visible`), `body` reserva el safe-area del notch
  (`env(safe-area-inset-bottom)`), las regiones que cambian solas son
  `aria-live`/`role="status"` y el scroll animado pasa por `scrollBehavior()`
  (`core.js`), que respeta `prefers-reduced-motion`
  (`test/accessibility.test.js`). Los listados vacíos dicen qué hacer
  (`emptyState` en `core.js`), no solo "sin datos".
- **Actividad de tools colapsable**: las tarjetas de tools de lectura
  (`read/list/glob/grep/fetch_url/git_*`) salen **colapsadas** (y `task`); al hacer
  click se despliega args + resultado. El SSE manda un `preview` (no el volcado
  completo): el resto se pide a `tool-result?callId=`. `renderStored` correlaciona
  los `role:'tool'` con sus `tool_calls` por `tool_call_id` para que el detalle
  sobreviva a un reload.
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

### Agente por objetivo

El agente es autonomo **dentro de un turno**, pero ninguno de sus frenos mide si el
trabajo **sirvio**. Un **objetivo** agrega un loop externo del harness que lo mide:
corre el turno, **verifica** contra criterios ejecutables y, si alguno falla, le pasa
el informe al intento siguiente. El modelo nunca decide si cumplio; lo decide la
verificacion.

```jsonc
// cuerpo de POST /api/chat (o meta.objective de la sesion)
"objective": {
  "goal": "migrar la base sin romper /api/health",
  "maxAttempts": 2,          // techo de intentos (default 2, tope 10)
  "maxTokens": 0,            // presupuesto del objetivo entero (0 = sin tope)
  "maxDurationMs": 0,        // idem, en tiempo de pared
  "criteria": [
    { "label": "los tests pasan", "run": "pnpm test", "expect": { "exitCode": 0 } },
    { "label": "health 200", "url": "http://127.0.0.1:4517/api/health", "expect": { "status": 200 } }
  ]
}
```

- Un criterio es `run` (comando) **o** `url` (GET, `expect.status` 200 por defecto);
  `expect` acepta `exitCode`, `status` y `stdout` (contiene), y todos deben cumplirse.
  Si un criterio declara `run` y `url` a la vez se **descarta**: es ambiguo.
- **Solo en modo `autonomo`**: pedir `objective` explícito en otro modo es un `400`
  (contradicción: no se verificaría nada) y el objetivo guardado en la sesión se
  **ignora** fuera de ese modo, para que volver a Build no arrastre una verificación
  invisible. Un `objective` que no normaliza también es `400`: antes se guardaba como
  `null` y un typo borraba el objetivo bueno.
- En la consola: el chip del composer (al lado del de carpeta) muestra el objetivo y
  abre el formulario (`public/objective.js`, `<dialog>` con filas `comando`/`URL`).
  Se muestra en Autónomo y también fuera de él si hay uno guardado, con `objective:
  null` para borrarlo. La verificación se dibuja como tarjeta con ✓/✗ por criterio
  (eventos `verify`; el `done` la rearma con `objective.results`, y al recargar la
  reconstruye `renderStored` desde el mensaje `name: 'objective'`).
- `runObjective` (`core/src/agent/runObjective.js`) no toca `runAgent`: lo llama en
  serie. Los criterios son `runCriterion` (`core/src/tools/criteria.js`) y la
  normalizacion, evaluacion e informe son puras (`core/src/agent/objective.js`).
- **Permisos**: los comandos de los criterios pasan por `evaluatePermission('bash')`
  igual que la tool; `allow` corre, `deny` no se ejecuta (y no se reintenta: el
  resultado viaja con `retryable: false`) y `ask` consulta una sola vez por comando.
- **Reintentos separados**: `withRetry` para el transporte, `[2 s, 5 s]` para un
  criterio que falla (un dev server tarda en levantar) y `[0, 5 s]` entre intentos.
- `stopReason` nuevos: `objective_met` (cumplido, `continuable: false`), `gave_up`
  (se agotaron los intentos) y el `aborted` de siempre. La respuesta final es el
  **informe de verificacion** (que se midio y que no), no la prosa del modelo.
- **Tres frenos del loop** (`runObjective`), y el `done` lleva `reason` para saber
  cual actuo (`attempts` | `no_progress` | `budget`):
  - `maxAttempts` (default 2, tope 10).
  - **No-progreso por huella** (`progressFingerprint` en `objective.js`): hash de
    (criterios que fallan + su detalle + archivos tocados en el intento). Tres
    intentos seguidos con la misma huella cortan con `reason: 'no_progress'`; no se
    corta a la segunda porque un intento puede fallar igual mientras arregla otra
    cosa. La huella **no** incluye la salida cruda del comando (un timestamp la
    haria cambiar siempre y taparia el no-progreso).
  - Presupuesto del objetivo (`maxTokens`/`maxDurationMs` de la declaracion, o los
    que reciba `runObjective`): se acumula entre intentos y se chequea **antes** de
    arrancar el siguiente. No reemplaza el presupuesto por turno de `runAgent`.
- **La verificacion queda guardada como mensaje** (`role: 'assistant'`,
  `name: 'objective'`, contenido JSON con `goal`/`attempts`/`met`/`results`): es lo
  que la consola dibuja como tarjeta **al recargar**, donde no hay eventos SSE.
  `NON_CONTEXT_NAMES` (`core/src/agent/compact.js`) lo excluye del contexto del
  modelo, igual que la marca de compactación.
- Cada intento arranca con historial propio (no acumula el transcript anterior: el
  conocimiento que viaja es el informe) y lo suyo se persiste igual en la sesion.
- CLI: `tamnora run "..." --goal "<texto>" --criteria "pnpm test" --url "http://…"`
  (repetibles; sale 0 solo si el objetivo se cumplio), con `--attempts <n>`,
  `--max-tokens <n>` y `--max-minutes <n>` para el presupuesto del objetivo.
- **Corre en todos los canales**: el objetivo del turno sale de `meta.objective` de
  la sesion y **solo en modo Autonomo** (`objectiveForSession` en
  `server/src/lib/objectiveTurn.js`, que comparten chat, Telegram y scheduler). En
  Telegram los intentos se repiten dentro del mismo mensaje editado y los criterios
  se autorizan con los botones de siempre; en el scheduler se autorizan solos
  (corre con `yes: true`). En el REPL se carga con `/objetivo <texto>` y
  `/criterio <comando|url>` (una URL se verifica con GET).
- **Escalado**: cuando se rinde (`gave_up`), el `done` lleva `needsHuman: true` y la
  consola ofrece la decisión con botones (`Seguir con otro enfoque` / `Revisá el
  objetivo` / `Dejalo por ahora`). **No pausa el run**: un formulario bloqueante
  (`ask_user`) quedaria esperando 15 min si el cliente se desconecto, asi que la
  decision es un evento, no una espera. El cierre lo dice: el chip muestra
  `✗ objetivo sin cumplir · <motivo>` (nunca `✓ terminado`) y `fraseFin` narra el
  resultado en voz (`objective_met` / `gave_up`).
- **Checkpoints por intento**: el checkpointer recibe `attempt` y lo guarda dentro
  de cada entrada del manifiesto; la clave sigue siendo el id del mensaje, para que
  `rewind` siga restaurando el turno entero y truncando el historial.

Diseño y fases en `docs/agente-por-objetivo.md`.

### Memoria y reglas por path

- **Memoria durable** (`core/src/memory/index.js`): por **proyecto** en
  `<cwd>/.tamnora/memory/` (`MEMORY.md` índice acotado a 200 líneas / 25 KB + un
  `.md` por tema). La escribe el agente con la tool `memory`
  (`read`/`write`/`search`/`list`; `write` = `ask`) y `createPromptBuilder` inyecta
  un bloque `## Memoria del proyecto` (head del índice) por workspace. Se edita en la
  pestaña **Memoria** o con `GET/PUT/DELETE /api/memory` (y `PUT /api/memory` para el
  índice). Config `memory.enabled` (default on).
- **Reglas por path** (`core/src/rules/index.js`): archivos `.md` (config `rules`,
  default `['.tamnora/rules/*.md']`) con frontmatter `paths:` (globs). Las que no
  tienen `paths` son estáticas y van al system prompt (como las instrucciones). Las
  contextuales se **inyectan en runtime** por el seam (`tool.after`) cuando una tool
  toca un archivo que matchea (`server/src/lib/rules.js`, dedup por run): son
  efímeras, entran al contexto de las rondas siguientes pero **no** se persisten
  (`runAgent.transient`).

### Procesos de desarrollo (dev servers)

- **Declaracion por proyecto** (`<proyecto>/.tamnora/procs.json`): la pestaña
  **procs** de la consola no autodetecta nada; muestra **chips** con los procesos
  que el proyecto declara:

  ```jsonc
  { "processes": [
    { "label": "backend",  "dir": "backend",  "command": "node", "args": ["index.js"], "port": 3000 },
    { "label": "frontend", "dir": "frontend", "command": "npm",  "args": ["run", "dev"], "port": 5173 }
  ] }
  ```

  Se lee del **cwd de la sesion**, asi que aplica solo al proyecto seleccionado;
  `dir` es relativo a la raiz y **no puede salirse** de ella (`loadProjectProcs`
  descarta lo que quede afuera o no exista).
- **Ejecucion** (`server/src/lib/procs.js`): el archivo **no habilita** nada por
  si solo. Al arrancar, el binario pasa por la allowlist `processes.allow`
  (`ctx.procs.allows`; los chips no permitidos salen deshabilitados).
- **Puertos**: `GET /api/ports/:port` (estado + PIDs) y `POST /api/ports/kill`
  matan el proceso que escucha; en la consola son `/port <puerto>` y
  `/portkill <puerto>`.
- **Arranque endurecido**: `POST /api/procs/start` y `.../:id/stop` exigen
  **conexión local** aunque haya usuario configurado, y `args` se valida (lista,
  máximo 32, 1000 chars, sin NUL/saltos). En Windows, cuando el comando se lanza
  con shell, se rechazan los metacaracteres (`&`, `|`, `<`, `>`, `^`, `%`, `!` y
  comillas dobles), que era el vector de inyección.
- **Detener libera el puerto**: `stop()` mata el árbol *y* a quien escuche en el
  `port` declarado (`killPort`), porque un dev server con watcher
  (`npm start` → nodemon/`tsx watch`) lanza el hijo real con `detached` y ese
  nieto no cuelga del árbol del padre: sobrevivía a "detener" y el puerto seguía
  tomado. La respuesta trae `port`/`freed` y la consola lo muestra como **alerta**
  (`procs-alert`, verde) arriba de las cards, no en el span del `cwd`. Lo mismo
  vale para el **puerto ocupado** al arrancar (el `409` se ve como alerta roja).
  `close()` (al apagar el server) **no** toca puertos: sólo mata los hijos.
- **No se arranca dos veces lo mismo**: `start()` rechaza un proceso si ya hay uno
  corriendo en ese puerto, o si comando+args+carpeta son idénticos. La ruta
  distingue el caso: si el puerto lo ocupa un proceso del panel dice cuál y que lo
  detengas; si lo ocupa algo ajeno, sugiere `/portkill <puerto>`. El `409` también
  evita el `Port already in use` mudo del dev server.
- **Quitar de la lista**: `DELETE /api/procs/:id` saca un proceso **detenido**
  (uno corriendo devuelve 400): las filas muertas se acumulaban hasta reiniciar el
  server. La consola ofrece *quitar* por fila y *limpiar* para todas.
- **Proyecto visible**: cada proceso muestra el nombre del proyecto (último
  segmento de su `cwd`, con la ruta completa en el tooltip) y la card se arma en
  dos filas (comando + proyecto + estado arriba, acciones abajo) porque el panel
  del explorador es angosto. El estado vacío tiene su propio padding y ya no
  queda pegado a los bordes.

### Preview remoto (vista previa)

La pestaña **preview** embebe un dev server. Si la consola corre en la misma
maquina, `http://127.0.0.1:puerto` alcanza; si se accede **remoto** (tablet por
tailscale), ese loopback apunta al dispositivo, así que hay que publicar el puerto.

- **Provider** (`tamnora.json` -> `preview`): `tailscale` (default; privado) o
  `none`. No hay proveedor publico.
- **Tailscale** (`startTailscalePreview`, `core/src/tunnel.js`): corre
  `tailscale serve --bg --https=<puerto del pool>` al puerto de dev y devuelve
  `https://<dns>:<puerto>`. El pool es `preview.tailscalePorts` (default
  **`[8443, 10000]`**; `tailscalePort` se sigue aceptando) y **443 queda
  reservado** al `serve` de la consola: publicar el preview en 443 pisaria el
  bridge. Cada puerto local usa un puerto HTTPS distinto, asi que se pueden
  tener **varios dev servers expuestos a la vez**. El `stop` es **puntual**
  (`stopTailscalePreview` → `tailscale serve --https=<p> off`): un `serve reset`
  borraria tambien el bridge. Ningun stop usa `serve reset`: `tamnora bridge
  --stop` apaga solo el handler de la consola (`stopTailscaleServe` →
  `tailscale serve --https=443 off`) y deja los previews vivos. El provider
  tailscale entra por loopback, asi que los guards locales (`localOk`) siguen
  confiando.
- **Puerto que no escucha en 127.0.0.1**: `tailscale serve` solo proxya a
  `http://127.0.0.1`, asi que antes de publicar se prueba el puerto de verdad
  (`probeLocalPort`, `core/src/procs/kill.js`, un `net.connect` de 500 ms) y se
  responde un 502 que dice qué hacer. Sin esto un dev server en `::1` (default de
  `localhost` en Node/Vite) o en la IP de la LAN publicaba un tunel que daba 502
  recien al navegar.
- **Endpoints** (`server/src/routes/preview.js`): `GET /api/preview` (lista
  `tunnels` + `tunnel` por compatibilidad), `POST /api/preview/tunnel { port,
  provider }` (idempotente por puerto; `409` si no queda puerto libre del pool) y
  `DELETE /api/preview/tunnel?port=<local>` (sin `port` cierra todos; `404` si
  ese puerto no tiene tunel). Los tuneles se guardan en `<casa>/previews.json` y
  al arrancar se **reconcilian** contra `serve status --json`
  (`parseServeStatus`): los handlers de tailscale sobreviven al server, y sin
  esto quedaban huerfanos (la consola ya no los veia ni podia cerrarlos).
  `POST`/`DELETE` piden conexion local (o sesion si hay usuario); remoto solo se
  pueden exponer puertos de procesos activos.
- **Consola**: el boton **tunel** abre el acceso remoto al puerto del input y
  **cerrar** cierra todos; los tuneles activos salen como chips (`:8443 → 5173`)
  sobre el iframe, con su `×`, y como fila en la pestaña **procs** con *detener*.
  El boton **↗** abre la vista previa en una pestaña nueva. **abrir** (y Enter)
  traducen un loopback a tunel cuando la consola corre en **otro dispositivo**
  (`isLocalHost`/`localPortOf`): antes cargaba `127.0.0.1` tal cual y el iframe
  quedaba en blanco sin aviso. Lo mismo al restaurar: una URL de loopback
  guardada desde la tablet no se recarga, se pide tocarla con *tunel*. La URL y
  el tamaño elegido se persisten en `localStorage`; el boton *preview* de un
  proc, y `preview_url` cuando la URL es local, abren por tailscale si la consola
  es remota.

### Tareas programadas y deshacer

- **Tareas programadas** (`core/src/schedule/cron.js` puro + `server/src/lib/scheduler.js`):
  specs `every N m|h`, `hourly`, `daily HH:MM` o cron (5 campos con `*`, listas,
  rangos, pasos). La tabla `schedules` guarda `type` (`agent` | `shell`), `spec`,
  `payload`, `cwd` y `next_run`. El scheduler (`ctx.scheduler`) hace un tick cada
  30 s: `shell` usa la allowlist de `procs`; `agent` corre un turno headless en una
  sesión con auto-approve (reusa `runManager`, así los canales notifican solos). Se
  manejan con `/api/schedules` (CRUD + `run`) y la pestaña **Tareas**.
- **Checkpoints/deshacer** (`server/src/lib/checkpoints.js`): por el seam
  `tool.before`, antes de cada `write`/`edit` se guarda la pre-imagen del archivo en
  la casa (`checkpoints/<sessionId>.json`), indexada por el id del mensaje del
  usuario. `POST /api/sessions/:id/rewind { turn }` restaura los archivos y trunca
  el historial; `GET /api/sessions/:id/checkpoints` lista los turnos. La consola
  ofrece **deshacer cambios** en el menú de cada mensaje del asistente.

### Hooks y plugins

- **Hooks** (`core/src/hooks/index.js` + `server/src/lib/hooks.js`): módulos `.mjs`
  que observan el ciclo de vida. Solo se cargan los **patrones declarados en
  `config.hooks[]`** (p. ej. `"hooks": [".tamnora/hooks/*.mjs"]`) o los **patrones
  guardados por proyecto** en la base (`projectHookPatterns`); la mera presencia de
  archivos en el `cwd` **no ejecuta nada**, así que abrir un repo de terceros es
  seguro. Exportan `{ name?, events: { '<tipo>': fn } }` o una función
  (wildcard `*`). Eventos: `run.start`/`run.end`, `tool.before`/`tool.after`,
  `session.compacting`/`session.compacted`. El runner los corre **aislados** (uno que
  tira no rompe el run) y con los datos redactados (`redactDeep`).
  `GET /api/hooks`, `POST /api/hooks/reload`.
- **Plugins** (`core/src/plugins/index.js` + `server/src/lib/plugins.js`): módulos
  `.mjs` que exportan
  `{ name, tools: [{ name, description, parameters, required, handler(args, ctx) }] }`.
  Igual que los hooks, solo se cargan desde `config.plugins[]` o de los patrones
  guardados por proyecto (`projectPluginPatterns`), nunca por presencia. Se exponen como
  `plugin__<plugin>__<tool>` (solo en modo agente) y pasan por permisos
  (`permissions[<tool>]`, default `ask`). `GET /api/plugins`,
  `POST /api/plugins/reload`.
- **Por proyecto y recargables**: el registro de plugins y el de hooks son **por
  carpeta** (los patrones son relativos al `cwd`) y se **recargan sin reiniciar el
  server** (`ctx.reloadPlugins(cwd)` / `ctx.reloadHooks(cwd)`, exposed en
  `POST /api/plugins/reload` y `POST /api/hooks/reload`). Por eso el agente puede
  crear un plugin o un hook y usarlo en el turno siguiente.

### Perfil del usuario

Datos que el agente conoce de la persona, guardados como JSON en `app.json` ->
`profile` (`{ address, name, language, notes, fields }`; `lib/profile.js`). `address`
es como hay que dirigirse ("Señor", "Amo", "Daniel"…); `fields` son pares libres para
lo que se agregue. Se editan en la pestaña **Perfil** de la consola o con
`GET/PUT /api/profile`, y `createPromptBuilder` los inyecta como bloque
`## Sobre el usuario` en el system prompt de **todas** las corridas del server
(consola, Telegram, subagentes), sin recargar nada.

### Dictado en el input

El micrófono del composer (`#mic-btn`, `MediaRecorder`) graba, manda el audio a
`POST /api/transcribe` como data URL base64 y **pega el texto en el input** para
editarlo antes de enviar. El endpoint reusa `lib/transcribe.js` (el mismo helper que
las notas de voz de Telegram) contra `POST {baseUrl}/audio/transcriptions`.

El proveedor activo no siempre sabe transcribir (p. ej. DeepSeek), así que hay un
proveedor/modelo propio (`app.json` -> `transcribe`, pestaña **Transcripción**) con
fallback: ajuste propio -> lo configurado en Telegram -> proveedor activo (`whisper-1`).
La misma pestaña elige el **motor**: `server` (el proveedor de arriba), `google`
(servicio de voz de Chromium/Google **desde el servidor**, sin API key ni depender del
navegador; `core/src/stt/google.js`, análogo no oficial al TTS de Edge) o `browser`
(Web Speech API del navegador, en vivo, sin pasar por el server; necesita el servicio
de Google y falla con `network` en Brave/sin internet).
Tiene un botón **probar** que graba con el micrófono y muestra ahí mismo el texto
devuelto (misma grabación que el composer vía `createRecording`).

La grabación del servidor usa **Web Audio** y devuelve un **WAV** (16 kHz mono PCM), no
el WebM de `MediaRecorder`: Groq rechaza (`400`) el contenedor "en vivo" de Chrome. El
botón del micrófono hace la **cuenta 3-2-1** (verde, titilando) y luego queda grabando
(verde); espera una **cola** (`REC_TAIL_MS`) antes de cortar, para no perder las
primeras/últimas palabras. No hay toasts de estado: solo se avisa en errores. El
`filename`/`mime` se derivan del data URL, el **idioma** configurado se manda como
ISO-639-1 (Whisper confunde el idioma si autodetecta en clips cortos) y el error del
proveedor viaja en el `502` (no un genérico).

### Manos libres (conversacion por voz)

La consola tiene un boton **manos libres** (`#hands-free-btn`) que arma un loop
conversacional: **escucha -> envia -> espera la voz -> vuelve a escuchar**, como
hablando con una persona. Se **auto-activa al elegir el modo Voz** (y se apaga al
salir); el usuario puede prenderlo/apagarlo en cualquier modo.

- `createRecording` (`public/app.js`) acepta VAD por **silencio** (`silenceMs`),
  timeout sin voz (`noSpeechMs`) y tope duro (`maxMs`); el dictado manual sigue
  igual (sin esas opciones, no interviene).
- El reproductor global expone `whenAudioIdle()` (`playNextAudio`/`stopAudio`
  avisan al vaciarse la cola): el loop no vuelve a escuchar hasta que el asistente
  **termina de hablar**, para no transcribir su propia voz.
- En manos libres `narrar` **fuerza** la lectura de la respuesta final aunque la
  narracion este apagada en Ajustes, y salta el arranque y las
  herramientas (charla, no bitacora).
- Requiere transcripcion configurada (pestaña Transcripcion) y TTS activo (Voz).
  iOS en segundo plano congela los timers: no opera en background.

### Canales de mensajeria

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

### Voz (TTS)

El agente **narra su progreso** (y, si se activa, **lee la respuesta final**): las
frases de progreso son cortas y armadas con **plantillas** a partir de los eventos
del run (`lib/announcer.js`), sin llamar al modelo. El cliente de sintesis (`core/src/tts/edge.js`, port del cliente de
voice-tts) usa el **WebSocket global de Node 22+** (undici acepta `origin`/`headers`
como bag no estandar) contra el servicio Edge Read Aloud: voces neuronales gratis,
sin API key ni dependencias. Salida **buffered** (`sintetizar(texto) -> Buffer`):
las frases son cortas y el MP3 ronda los 50-150 KB.

- **Motor de síntesis** (`server/src/lib/ttsEngine.js`): `sintetizarVoz(ctx, ...)`
  usa `POST /audio/speech` del proveedor cuando el modelo **habla** (capacidad
  `tts`, o el ajuste `app.json` -> `tts.model`); si no, o si el proveedor falla,
  cae a Edge. Una voz de Edge que el proveedor no conoce se reintenta una vez
  con `alloy`. El endpoint `GET /api/tts` y Telegram pasan por este helper (el
  `doctor --voz` sigue probando Edge directo).
- Los eventos del turno llevan `say` (la frase): `start`, `tool_call` (deduplicada y
  **como mucho una cada 20 s**, `createFiltroTools`), `done`/`aborted`/`error`.
  `say` viaja en el payload del evento, asi la consola no duplica plantillas.
- **Leer la respuesta**: `tts.announce.answer` (default off) hace que al cerrar el
  turno la consola lea la **respuesta final limpia** (`speechText` en
  `public/markdown.js`: saca bloques de codigo, tablas y marcas de markdown, y
  recorta a ~1500 chars) en vez de la plantilla de cierre. Si la respuesta era solo
  codigo, cae al cierre.
- **Consola web**: la pestaña Voz de ajustes (activar, voz, velocidad, que anunciar)
  persiste en `app.json` -> `tts`. **Un único reproductor global** (`#audio-player`)
  encola TODO el audio (narración, `speak`, `/audioresumen`, prueba de voz) y
  reproduce **de a uno, en orden**, con controles visibles (pausa/play, barra de
  progreso, contador de cola y **detener** que vacía la cola). Antes cada audio
  abría su propio `<audio>` y, si el modelo pedía dos, sonaban encimados y sin
  forma de pararlos. Solo narra un turno **vivo** (`turn.live`): el replay de una
  reconexion no habla, y una frase encolada hace mas de 45 s se descarta (`maxAgeMs`).
  La **respuesta final** no vence: puede quedar en cola detras de un audio largo
  y hay que leerla igual. El autoplay lo habilita el click en el switch de ajustes.
- **Tool `speak`** (`core/src/tools/`): cuando el usuario pide audio, el agente
  llama `speak({ texto })` y el **cliente** sintetiza y entrega (la consola encola
  el audio en el reproductor global y deja un botón *escuchar* en la tarjeta;
  Telegram manda una nota de voz). El executor solo valida/acota el texto
  (`MAX_SPEAK_TEXT`), porque la entrega depende de cada cliente; el endpoint
  `/api/tts` vuelve a acotar a `MAX_TEXTO` (2000).
- **Telegram**: manda audio **solo si el usuario lo pide explicitamente**: la tool
  `speak` (ej. "Responde con audio: ...") o `/audioresumen`. El cierre del turno
  **no** manda nota de voz, ni siquiera con la voz activada; el texto del resumen de
  cierre se sigue mandando como mensaje. La nota de voz usa OGG/Opus con `ffmpeg`
  en el PATH (`sendVoice`, `lib/ffmpeg.js`) y cae a MP3 (`sendAudio`) sin ffmpeg.
  Un fallo del TTS se loguea y no rompe el run.
- Servicio no oficial: si todo empieza a dar 403, cambio de protocolo/token de
  Edge (actualizar `EDGE_VERSION`/`TRUSTED_CLIENT_TOKEN`). Desde octubre de 2026
  la sintesis se hace por `api.msedgeservices.com/tts/cognitiveservices/websocket/v1`
  (Edge 155) con el token como `Ocp-Apim-Subscription-Key`; el host viejo
  (`speech.platform.bing.com/edge/v1`) responde 403. La **lista de voces** sigue
  en el host viejo. Tope de texto por sintesis: `MAX_TEXTO` (2000).
- **Reintento y rate-limit**: `sintetizar` reintenta **una** vez un fallo de
  transporte antes de recibir audio (`opciones.reintentos`/`pausaReintentoMs`).
  Un corte a mitad de stream no se reintenta (seria audio truncado) ni un rechazo
  con la conexion abierta (el servicio decidio). El servicio se **queja si se le
  abren conexiones seguidas** (fallo de handshake): entre sintesis hay que esperar
  (~3 s), y por eso el canary y `doctor --voz` esperan antes de cada intento. Los
  formatos `riff-*`/`raw-*` ya **no sirven** (cierra sin mandar audio): solo MP3.
- **Canary de servicios vivos**: `pnpm canary` corre `core/test/servicios-vivos.test.js`
  con `TAMNORA_LIVE=1` y toca los servicios de verdad (sintesis real, catalogo de
  voces e ida y vuelta TTS->STT con ffmpeg en el medio). Sin `TAMNORA_LIVE` esos
  tests quedan *skipped*. Lo agenda el workflow `.github/workflows/canary.yml` (cron
  diario + `workflow_dispatch`) para enterarse de un cambio de protocolo antes que
  un usuario. `tamnora doctor --voz` es la version local: sintetiza con la voz
  configurada y, si falla, con la default para distinguir "servicio caido" de
  "esa voz ya no existe".
- Voz default `es-AR-ElenaNeural` (`VOZ_POR_DEFECTO`), configurable desde la
  pestaña Voz o `PUT /api/tts/settings`.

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
  `ghp_…`, `gsk_…`, token de Telegram, ...). `/api/mcp` devuelve el `env`
  **enmascarado** (`maskEnv`). La redaccion no es solo MCP: **todo tool result**
  pasa por `redactSecrets` al salir del executor (`normalizeToolOutput` en
  `runAgent`, con los secretos conocidos via `ctx.secretExtra()`: API keys
  guardadas, `authSecret`, token de Telegram), asi una clave que aparezca en un
  `read`/`bash` no llega al historial, la UI ni los canales.
- Las tools se exponen como `mcp__<servidor>__<tool>` (sanitizado, max. 64 chars) y se
  combinan con las locales en `createTools({ mcp })`.
- **Recursos y prompts**: al conectar, si el server los anuncia se listan y se
  exponen como tools sinteticas `list_resources` / `read_resource` / `list_prompts`
  / `get_prompt`. `notifications/tools/list_changed` marca la lista como vieja y
  se refresca con `refreshTools()`. Las sesiones stdio se **reconectan** solas una
  vez si el proceso murio. `tamnora mcp [--json]` (que combina `tamnora.json` + la
  base de la consola, solo los habilitados) y `/api/mcp?connect=1` los muestran.
- En Windows, comandos "pelados" (`npx`, `uvx`) se lanzan con shell; rutas absolutas sin
  shell (`server.shell` lo fuerza). Con `shell: true` los `args` se validan contra
  metacaracteres (`SAFE_SHELL_ARG`, igual que `lib/procs.js`), porque Node los
  concatena sin escapar y un arg con `&`/`|` inyectaria comandos.
- **Webs con JavaScript/Cloudflare**: `fetch_url` es un GET crudo y no las puede
  leer, pero las tools `screenshot` / `console_errors` si (navegador headless). Para
  automatizacion de navegador mas completa, registrar un MCP (Playwright) desde
  Ajustes → MCP o con `install_mcp` (`npx -y @playwright/mcp@latest`).
- **Catalogo y busqueda**: `core/src/mcp/catalog.js` trae un catalogo curado
  (`MCP_CATALOG`) que la consola muestra en **sugeridos**; se agregan
  **deshabilitados** y el usuario los prende. `GET /api/mcp/catalog` lo sirve y
  `POST /api/mcp/import { catalog: "<id>" }` agrega uno. `GET /api/mcp/search?q=`
  busca en el registro oficial; el agente tiene `search_mcp` (read-only) y
  `install_mcp` (con `registry`). El registro oficial es
  `registry.modelcontextprotocol.io`; no scrapear `mcpservers.org`. El registro
  devuelve **una entrada por versión publicada** del servidor, así que
  `dedupeRegistryServers` (`mcp/registry.js`) se queda con la vigente (`isLatest`)
  por nombre, y los resultados muestran **autor** (`publisherOf`, del namespace:
  `io.github.x/y` → `github.com/x`), **versión**, repo, transporte y chip
  **oficial** (estado activo en el registro).
- **Agente**: `search_mcp`/`list_mcp` son `readOnly` (todo modo) y no instalan;
  `install_mcp`/`remove_mcp` viven en modo agente y piden permiso (`ask`). El `env`
  de los `requiredEnv` que devuelve el registro viene con placeholder `env:VAR`.
- **Carga diferida (progressive disclosure)**: inyectar el esquema de todas las
  tools MCP en cada turno es ruido de contexto. `core/src/tools/mcp.js` resuelve
  esto como las skills: con **muchas** tools, `createTools` expone solo las
  **fijadas** mas una tool router `mcp_call({ tool, args })`, y el **indice**
  compacto (`buildMcpIndex(mcp.tools)`) viaja en el system prompt. `mcpMode`
  (`auto` default | `eager` | `lazy`): `auto` difiere recien arriba de
  `MCP_AUTO_THRESHOLD` (12). `mcpPinned` fija tools por nombre
  (`mcp__postgres__query`) o por servidor (`postgres`, que fija todas las suyas).
  Se edita en la pestaña **MCP** (modo + fijas + conteo) o con `PUT /api/settings`;
  `GET /api/mcp` devuelve `mode`/`pinned`/`toolCount`/`lazy`. `buildMcpRegistry`
  ahora tambien devuelve `tools` (`name`/`server`/`serverName`/`description`) para
  armar el indice. Aplica a consola, Telegram, subagentes, `run`, `repl` y
  scheduler (todos leen `mcpMode`/`mcpPinned`).
- **Permisos**: las tools MCP (y el router `mcp_call`) pasan por el **mismo control
  de permisos** que las locales (`evaluatePermission`): default **`ask`** (no
  `allow` como antes, que se ejecutaban sin consultar). La evaluacion y el prompt
  usan el **nombre real** de la tool (`mcp__<server>__<tool>`), asi que se permite
  por tool: `permissions: { "mcp__postgres__query": "allow" }`. En headless/subagentes
  (`yes:false`, sin `onAsk`) se deniegan salvo que la config las habilite; Telegram y
  la consola preguntan con sus botones.
- **Alcance (global o proyecto)**: un MCP guardado tiene `scope` (`global` default, o
  `project` para la carpeta desde la que se instalo) y `cwd`. Los de alcance `project`
  **solo** se conectan en sesiones de esa carpeta: el registro global se comparte y
  el de proyecto se arma aparte (`server.js`: `globalRegistry` + `projectRegistries`).
  `GET /api/mcp?cwd=<dir>` acota la lista a los que aplican a esa carpeta. El merge
  (`core/src/mcp/merge.js`: `mergeMcpServers`) es **compartido por el server y el CLI**.

## Autonomia: que el agente pueda conseguir herramientas

El agente puede **instalar y crear** herramientas sin que el usuario las monte a
mano. Todo pasa por permisos (`ask` por default), pero el usuario puede preaprobar
por tool desde Ajustes → Agente → *permisos por herramienta*.

- **Bloque de capacidades** (`core/src/agent/capabilities.js`:
  `buildCapabilitiesBlock`): el system prompt le dice al modelo **que puede
  conseguir una tool si le falta** (MCP del registro, MCP propio, plugin, skill,
  subagente, hook) y cuando conviene cada una. Sin esto la autonomia existe pero
  no se anuncia y el modelo se declara bloqueado. Es **por modo**: en Plan/Voz solo
  se promete lo que esta expuesto (`list_mcp`, `search_mcp`, `list_skills`,
  `search_skills`, `skill`). Los subagentes **no** lo reciben (no tienen las tools
  de administracion).
- **Tools de administracion** (`server/src/lib/agentTools.js`): `list_mcp`,
  `search_mcp`, `install_mcp`, `remove_mcp`, `list_skills`, `search_skills`, `skill`,
  `install_skill`, `memory`, `install_plugin`, `install_agent`, `install_hook`. Las
  de escritura (las `install_*`) solo en modo agente.
  - `install_mcp` **verifica la conexion**: tras registrar, conecta y devuelve
    cuantas tools quedaron (o el error real del arranque). Las rutas locales de
    `command`/`args` se **absolutizan** contra la carpeta de la sesion (si no, el
    MCP stdio las resuelve contra el cwd del proceso del server).
  - `install_skill` acepta `scope: project` (queda en `<cwd>/.tamnora/skills/`) o
    `global` (en la casa, para todos los proyectos).
  - `install_plugin` / `install_hook` escriben el `.mjs` en el proyecto, **habilitan
    los patrones** de ese proyecto en la base y **recargan**: la tool queda
    disponible en el turno siguiente.
- **Politica de permisos desde la consola**: `permissions` vive en la base
  (setting `permissions`) y **pisa** lo de `tamnora.json` (`ctx.effectivePermissions()`).
  Se edita con `PUT /api/settings { permissions }` o en Ajustes → Agente. Una clave
  con **comodin en el nombre de la tool** matchea (`"mcp__*": "allow"`,
  `"plugin__*": "deny"`): lo resuelve `evaluatePermission` (`core/src/tools/permissions.js`).
- **Paridad CLI ↔ Server**: el CLI (`run`, `repl`) ve los MCP guardados en la
  base (ademas de `tamnora.json`), carga las **skills** (indice + tool `skill`) y
  tiene las tools de administracion (`cli/src/lib/adminTools.js`), con recarga del
  registro MCP en caliente (`cli/src/lib/toolset.js`).

## Skills

Instrucciones especializadas (`core/src/skills/`) en `<casa>/skills/<id>/SKILL.md`
y `<cwd>/.tamnora/skills/`; las habilitadas se inyectan al system prompt (índice
`lazy` por defecto o cuerpo completo en `eager`). El "enabled" vive en el setting
`disabledSkills`.

- **Catalogo**: `core/src/skills/catalog.js` (`SKILLS_CATALOG`) con skills genéricas;
  la consola las muestra en **sugeridas** y `POST /api/skills { id }` las instala
  **deshabilitadas**. `GET /api/skills/catalog` las lista.
- **Busqueda**: `searchSkillsGithub` (`GET /api/skills/search?q=`) busca en GitHub
  (`filename:SKILL.md` si hay `GITHUB_TOKEN`/`GH_TOKEN`; si no, buscador de repos).
  `skills.sh` no es scrapeable (pide OIDC), asi que se resuelve por GitHub.
- **Import remoto** (`skills/remote.js`): `fetchSkillFromGithub` resuelve el
  `SKILL.md` con `resolveSkillDir` — el `slug` pedido, la raiz del repo, **la
  unica skill del repo** (aunque viva en `skills/<nombre>/`, como
  `cloudflare/security-audit-skill`) o la carpeta homonima al repo; con varias
  skills y sin match, el error lista los slugs para instalar con
  `owner/repo/<slug>`.
- **Agente**: `search_skills`/`list_skills`/`skill` son read-only; `install_skill`
  (contenido, URL o `ref`) escribe en la casa y pide permiso (`ask`).
- **`/autoskill`** (<https://autoskills.sh/>): es un **CLI de npm** (`npx autoskills`),
  no una API, asi que no se reimplementa: `POST /api/autoskill` corre el oficial en la
  carpeta de la sesion y devuelve su salida. Sin `yes` va con `--dry-run` (muestra que
  instalaria); el comando de la consola pide confirmacion antes de escribir.

## Subagentes

Definiciones en markdown (`AGENT.md` con frontmatter) en `<casa>/agents/<id>/` o
`<cwd>/.tamnora/agents/<id>/` (tambien `<id>.md` suelto). El registro vive en
`core/src/agents/`; el workspace gana sobre la casa en colisiones de id. El
estado on/off vive en el setting `disabledAgents`.

```md
---
name: Revisor
description: Busca bugs en los cambios
provider: openai             # opcional (default: el del run)
model: gpt-...               # opcional
mode: plan                   # plan | agent | voice
effort: high                 # opcional
maxRounds: 6
tools: read, grep, glob
skills: code-review, tests   # ausente/null = todas; [] = ninguna
---
Instrucciones del subagente...
```

- **Mencion explicita en el chat** (`@luke`): `server/src/lib/mentions.js` resuelve la
  mencion **antes de abrir el SSE** (una vez abierto ya no se puede responder 400) y
  agrega una directiva de sistema para que el turno delegue con `task` en ese
  subagente. Un id que no existe responde 400 con los habilitados: antes lo tomaba el
  agente principal en silencio. Se usa el **id** (no el `name` del frontmatter, que
  puede tener espacios) y un email (`luke@ejemplo.com`) no es mencion. En la
  consola, escribir `@` al principio del mensaje abre la lista de subagentes
  habilitados (`updateMentionMenu` en `public/commands.js`, lógica pura en
  `mentionQuery`/`mentionMatches` de `public/chatFormat.js`).
- Se listan en el system prompt del agente principal (`buildAgentsIndex`) y se
  delegan con `task({ agent: "<id>", prompt })`; sin `agent` se crea uno ad hoc
  de solo lectura. `task` expone `agent` como enum solo con los habilitados.
- **Contrato de ejecución** (`server/src/lib/tasks.js`): el subagente trabaja,
  reporta y **se detiene**. Corre con los mismos permisos y presupuestos que el
  turno padre (`autoApprove`/`onAsk`/`onQuestion`, `maxTokens`, `maxDurationMs`,
  `stallWarnMs`): antes no los heredaba, asi que todo permiso `ask` caia en `deny`
  y un subagente con escritura reportaba "no pude" cuando el harness le habia
  dicho que no. Su techo de rondas sale de `resolveMaxRounds`: un `maxRounds: 0`
  en el AGENT.md significa **"no declarado"** (asi lo normaliza
  `parseAgentMarkdown`), no "sin tope"; en `config.agents.maxRounds` el `0` **si**
  es sin limite. Si lo corta el tope de rondas, el no-progreso o el presupuesto,
  el `agent_end` lleva `stopReason`/`reason`/`rounds`/`wrappedUp` y el informe al
  padre lo dice ("se cortó por el tope de rondas a las N rondas"): antes todo
  corte se reportaba como `done`. `stall` y `retry` se reenvian con su `agentId`.
- Cada subagente aporta provider/modelo/modo/tools/skills/esfuerzo/maxRounds y su
  propio system prompt (`buildSubagentPrompt`), pero **nunca amplia el modo del
  padre** (`clampMode` en `server/src/lib/tasks.js`). Las skills declaradas
  reemplazan el bloque general (`skillsBlockFor`); `[]` no inyecta ninguna y
  ausente hereda todas. El catalogo del padre no se hereda dentro del subagente.
- CRUD en la consola (**Ajustes → Subagentes**) y en `/api/agents`; el modal
  edita frontmatter + cuerpo. `DELETE` solo borra los de la casa (los del
  workspace se administran en el repo).
- Tests: `core/test/agents.test.js` (parseo/registro),
  `server/test/agents.test.js` (CRUD y resolucion del subagente) y
  `server/test/subagentRuntime.test.js` (frenos, reporte del corte, permisos y
  reenvio de `stall`).

## Convenciones de codigo

- JavaScript/JSX puro (sin TypeScript), ESM, comillas simples.
- **Dependencias**: el runtime usa **solo modulos de Node**. Agregar una dependencia es
  una decision de producto: justificarla y evitar hacerlo salvo que aporte un salto claro.
- No agregar comentarios salvo que aporten contexto no obvio.
- Mantener la logica de negocio fuera de las capas de UI.
- **La doc es este archivo y se mantiene al dia**: toda ruta nueva de `/api/*` se
  agrega a la tabla de endpoints (y una ruta que se borra se saca de la doc).
  `test/docsSync.test.js` cruza las rutas registradas en el server con los
  `/api/...` que menciona AGENTS.md y falla ante cualquier deriva.

## Entorno

- **Node >= 22.13** (`package.json` → `engines.node`; lo verifica `tamnora doctor`).
- Variables de entorno del harness se acceden con `envValue`/`getEnv` (`core/src/env.js`).
- Las API keys nunca se hardcodean ni se commitean; van en `.tamnora/` o via `env:VAR`.

## Estado y persistencia

- Estado en la base global de la casa (SQLite), fuera del repo.
- No introducir librerias de estado global.
- **Los resultados de tools se recortan al guardar** (`capToolContent` en
  `storage/sqlite.js`): un `read`/`bash` verboso guardaba el volcado entero para
  siempre y era lo que mas pesaba al reabrir una sesion. Se conservan los primeros
  `MAX_TOOL_CONTENT_CHARS` (32 KB) y el resto queda marcado con el total, asi el
  modelo sabe que hay un corte. El texto del usuario y del asistente **no** se toca.
- **Historial paginado en la consola**: `getMessagesPage` ordena por `rowid` (no por
  `created_at`, que empata dentro de un mismo lote) y devuelve `hasMore` +
  `oldestCursor`. La consola pide la ultima pagina y el resto con *cargar
  mensajes anteriores*. Los canales y el agente siguen usando `getMessages` completo.
- **Origen del mensaje** (`messages.channel`): `console` | `telegram` | `cli` |
  `scheduler`, escrito por `buildUserMessage(input, images, channel)` y por los
  puntos que persisten (`routes/chat.js`, `telegram/run.js`, `scheduler.js`,
  `cli/src/lib/runtime.js`). La consola muestra un chip con el origen sólo cuando
  **no** es `console` (`channelLabel` en `public/chatFormat.js`). El historial
  viejo queda en `NULL` y sin chip: deducirlo de los vínculos `telegram:*` sería
  mentir, porque el chat cambia de sesión.
- **Mantenimiento de la base** (`tamnora db`): `--stats` (tamaño, páginas libres,
  sesiones/mensajes/eventos/subagentes), `--vacuum` (compacta; se niega si el server
  corre) y `--prune-days <n>` para borrar sesiones sin actividad, que **cuenta sin
  borrar** salvo `--yes`. `deleteSession` borra también `session_events` y `agents`:
  antes quedaban huérfanos y la base no bajaba nunca. Medido en una casa real:
  127 MB con **0 páginas libres**, o sea que `VACUUM` no recupera nada — lo que
  ocupa es historial (10 sesiones eran el 46%).
- **Export/import de configuracion** (`tamnora config`): `core/src/config/portable.js`
  arma un JSON con `app.json` + proveedores + ajustes (`exportConfig`) y lo aplica
  sobre otra instalacion (`importConfig`). Los secretos (API keys, `user`,
  `authSecret`, token de Telegram) se **enmascaran** (`MASKED`) salvo `--with-secrets`;
  al importar, los enmascarados se **saltan** y se conserva lo existente. No incluye
  sesiones/historial, MCP servers ni tareas programadas. `tamnora config path` muestra
  donde vive la casa. Aplica con el server detenido (lo frena el comando).

## Git

- Mensajes de commit en espanol, con prefijos tipo `feat:`/`fix:`.
- No commitear, hacer push ni abrir PRs salvo que se pida explicitamente.
- Nunca commitear `.tamnora/`, `tamnora.json`, `.env*`, `.npmrc`, `*.db`.

## Release y mantenimiento

- **Version nueva en la consola**: `GET /api/update` (cacheado 10 min, lee el
  registro npm con `fetch`, sin depender de `npm` en el PATH) y un banner
  `#update-banner` con boton **actualizar** y "mas tarde" (descartable por
  version; solo aparece si npm tiene una version **mas nueva**). Un click en la
  version del topbar fuerza el chequeo (`?force=1`) y avisa por toast si estas al
  dia. `POST /api/update` es privilegiado: **solo loopback**
  (`requireLocal`); lanza `harness/scripts/self-update.mjs` detached, responde y
  se apaga (`ctx.shutdown`). El script espera la muerte del server (en Windows
  libera los archivos), corre `npm i -g`, y lo relanza con el codigo nuevo; la
  consola hace poll de `/api/health` hasta que vuelve y recarga. Es la causa
  tipica de "actualizo pero sigue igual": el server no se reiniciaba.
- `core/src/version.js` expone `compareVersions`/`fetchLatestVersion`/
  `packageRoot`; los usan el server y el CLI (que ya no depende de `npm view`).
- `tamnora update [--check|--yes] [--no-restart]`: compara con npm e instala la
  ultima version. **Detiene el server gestionado antes de instalar** (Windows
  bloquea los archivos) y lo reinicia; avisa si `npm root -g` no coincide con la
  copia en uso (drift entre instalaciones).
- `tamnora autostart install|remove|status`: arranque automatico del server
  (acceso directo + `.vbs` en Windows, LaunchAgent en macOS, systemd user en Linux).
  `status` dice si esta instalado y donde.
- `tamnora uninstall [--yes] [--purge] [--keep-server]`: deshace lo instalado.
  Detiene el server y quita el arranque automatico; **no** borra la casa (tiene el
  historial y las API keys) salvo `--purge`, y **no** corre `npm uninstall -g` por su
  cuenta: imprime el comando. Sin `--yes` solo muestra que haria.
- Release (solo el dueno): `npm run release -- <patch|minor|major|prerelease|X.Y.Z>`
  (`scripts/release.mjs`). Actualiza `package.json` + `CHANGELOG.md`, commitea
  `chore(release): vX.Y.Z`, taggea, hace push y publica en npm. `--dry-run`,
  `--tag`, `--notes`, `--preid`, `--yes`, `--skip-tests`, `--no-push`.
