# Documentación de Tamnora Harness

Documentación de referencia completa: instalación, arquitectura, CLI, API interna
(functions y methods), tools, proveedores, MCP, almacenamiento, evaluación y
servidor HTTP.

- **Paquete**: `@danieltmn/tamnora` (raíz del repo).
- **Runtime**: Node.js puro (sin dependencias en tiempo de ejecución).
- **Versión documentada**: `0.11.3` (ver [`CHANGELOG.md`](CHANGELOG.md)).

---

## Índice

1. [Requisitos e instalación](#1-requisitos-e-instalación)
2. [Arquitectura](#2-arquitectura)
3. [Conceptos clave](#3-conceptos-clave)
4. [CLI (línea de comandos)](#4-cli-línea-de-comandos)
5. [Core API](#5-core-api)
6. [Tools locales](#6-tools-locales)
7. [Proveedores](#7-proveedores)
8. [Resiliencia y contexto](#8-resiliencia-y-contexto)
9. [MCP (Model Context Protocol)](#9-mcp-model-context-protocol)
10. [Almacenamiento (SQLite)](#10-almacenamiento-sqlite)
11. [Evaluación](#11-evaluación)
12. [Servidor HTTP y consola web](#12-servidor-http-y-consola-web)
13. [Configuración y entorno](#13-configuración-y-entorno)
14. [Desarrollo, tests y release](#14-desarrollo-tests-y-release)
15. [Recetas end-to-end](#15-recetas-end-to-end)
16. [Apéndices](#16-apéndices)

---

## 1. Requisitos e instalación

- **Node.js >= 22.5** (usa `node:sqlite`).
- Windows, macOS o Linux.

```bash
npx @danieltmn/tamnora --help      # sin instalar
npm i -g @danieltmn/tamnora        # binarios `tamnora` y `tamnora-server`
```

En el repo (desarrollo), se usa **pnpm** desde la raíz:

```bash
pnpm install
pnpm tamnora --help
```

---

## 2. Arquitectura

El repo raíz **es** el paquete publicable. Los tres paquetes internos son
`siblings` a la misma profundidad y se alcanzan por rutas relativas
(`../../../core/src/index.js`).

```
harness/
  packages/
    core/      # @tamnora/core  — engine: agente, providers, tools, mcp, config, storage, eval
    cli/       # @tamnora/cli   — bin `tamnora` (run|repl|tui|eval|mcp|serve|server|user|bridge|...)
    server/    # @tamnora/server— HTTP + SSE sin dependencias + consola web (public/)
  scripts/
    mock-provider.mjs     # proveedor local de prueba (OpenAI-compatible + Ollama)
    mcp-echo-server.mjs   # servidor MCP stdio de demo
    example-dataset.jsonl # dataset de ejemplo
  tamnora.example.json    # plantilla de tamnora.json
scripts/release.mjs       # release (bump + changelog + tag + push + npm publish)
```

Capas:

| Capa | Directorio | Responsabilidad |
|---|---|---|
| Engine | `harness/packages/core/src` | Lógica de negocio, sin I/O de UI |
| CLI/TUI | `harness/packages/cli/src` | Presentación y comandos |
| Server | `harness/packages/server/src` | REST + SSE + archivos estáticos |

Cada paquete expone un shim de reexport hacia el core:

- `harness/packages/cli/src/lib/core.js` → `export * from '../../../core/src/index.js'`
- `harness/packages/server/src/lib/core.js` → idem

---

## 3. Conceptos clave

### Casa de Tamnora (home)

Directorio global (por usuario, no por proyecto) donde viven la configuración de
la app, la base SQLite, logs y runtime:

- Windows: `%APPDATA%\tamnora`
- macOS: `~/Library/Application Support/tamnora`
- Linux: `~/.config/tamnora`

Override con `TAMNORA_HOME` o `--home`. Contenido:

```
<tamnora-home>/
  app.json          # configuración de la app (puerto, túnel, authSecret, user)
  tamnora.db        # base SQLite global (WAL)
  runtime.json      # server en ejecución (pid, url, cwd, ...)
  .tamnora.pid      # pid del server
  bridge.json       # estado del acceso remoto (tailscale/legacy)
  logs/
    server.log
    bridge.log
  autostart.vbs     # (Windows) launcher oculto, si se instaló autostart
```

### Base global

`databasePath(cwd)` resuelve la base **global** de la casa (no por proyecto) y
migra una sola vez la base legacy `<cwd>/.tamnora/tamnora.db`. `TAMNORA_DB` la
sobrescribe (útil en tests).

### Workspace

Carpeta de trabajo sobre la que operan las tools. Todas las rutas son
**relativas al workspace** y están confinadas por `resolveInRoot`. Cada sesión
guarda su propio `cwd`.

### Sesión

Unidad de conversación persistida (`sessions` + `messages`) con su `provider`,
`model` y `cwd`. Tiene `meta` con `goal` (objetivo) y `summary` (tras un
`compact`).

### Modo de agente

`agent` (por defecto, puede escribir/ejecutar) y `plan` (solo lectura). Ver
`MODES` en la sección 5.4.

Independiente del modo, el ajuste **`strictScope`** (global, en `settings`)
agrega una directiva al system prompt para hacer **solo lo pedido** (sin
refactors, mejoras ni cambios extra; preguntar antes de ir más allá). Se combina
con `agent` o `plan` y aplica a consola, Telegram, subagentes, `run`, `repl` y
TUI. Se prende con `--strict` (run/TUI/repl), `/estricto` (TUI, repl, Telegram),
el toggle de la pestaña Agente de la consola o `PUT /api/settings`.

### Permisos de tools

`allow` | `ask` | `deny`, por tool o por mapa de patrones (para `bash`).

---

## 4. CLI (línea de comandos)

### 4.1 Invocación

```bash
tamnora [comando] [opciones]
```

- Sin comando y con TTY → **TUI** full-screen; sin TTY → **REPL** de línea.
- `tamnora --help` / `-h` / `help` → ayuda.
- `tamnora --version` / `-v` → versión (leída de `package.json`).

Códigos de salida: `0` OK, `1` error, `130` cancelado por el usuario (SIGINT).

### 4.2 Tabla de comandos

| Comando | Qué hace |
|---|---|
| `tamnora` | TUI (o REPL sin TTY) |
| `tamnora tui` | Consola full-screen |
| `tamnora repl` | REPL de línea |
| `tamnora run "<prompt>"` | Tarea headless (una o varias rondas) |
| `tamnora eval <dataset>` | Evaluación tareas × modelos × trials |
| `tamnora mcp` | Lista servidores MCP, tools, recursos y prompts |
| `tamnora serve` | Consola web en primer plano |
| `tamnora server [...]` | Server como servicio (daemon) |
| `tamnora user [...]` | Usuario local (login del server) |
| `tamnora bridge [...]` | Acceso remoto (tailscale por default) + QR |
| `tamnora autostart install\|remove` | Arranque automático del server |
| `tamnora doctor` | Verifica Node, casa, puerto y base |
| `tamnora update` | Busca/instala una versión nueva |
| `tamnora init` | Crea `tamnora.json` |

---

### 4.3 `init`

Crea `tamnora.json` con `DEFAULT_CONFIG` si no existe.

```
tamnora init [--dir <path>]
```

| Opción | Descripción |
|---|---|
| `--dir <path>` | Directorio destino (default: cwd) |
| `-h, --help` | Ayuda |

---

### 4.4 `run`

Ejecuta una tarea headless y opcionalmente la persiste.

```
tamnora run "<prompt>" [opciones]
```

| Opción | Descripción |
|---|---|
| `--provider <id>` | Proveedor (openrouter, deepseek, groq, ollama, ...) |
| `--model <id>` | Modelo |
| `--dir <path>` | Proyecto (`tamnora.json` / `AGENTS.md`) |
| `--session <id>` | Continuar una sesión existente |
| `-c, --continue` | Continuar la última sesión |
| `--system <texto>` | Instrucciones de sistema extra |
| `--max-steps <n>` | Techo de rondas de tools (opcional; `0` = sin límite, default) |
| `--tools <lista>` | Tools habilitadas (coma), ej. `read,list,grep` |
| `--no-tools` | Desactiva todas las tools |
| `--strict` / `--no-strict` | Hacer solo lo pedido (alcance estricto) |
| `-y, --yes` | Aprueba automáticamente los `ask` |
| `--json` | Salida JSON (sin streaming) |
| `-h, --help` | Ayuda |

Con `--json` imprime `{ output, stopReason, rounds, sessionId, provider, model }`.
En texto, el stream va a stdout y el resumen (`session <id>`) a stderr.

---

### 4.5 `repl`

REPL de línea con comandos `/`.

```
tamnora repl [--provider <id>] [--model <id>] [--dir <path>]
             [--max-steps <n>] [--tools <lista>] [--no-tools]
             [--strict | --no-strict] [-y]
```

Comandos internos:

| Comando | Acción |
|---|---|
| `/model <id>` | Cambia el modelo |
| `/provider <id>` | Cambia el proveedor |
| `/system <texto>` | Reemplaza el system prompt |
| `/strict` / `/estricto [on\|off]` | Activa/desactiva el alcance estricto |
| `/clear` | Limpia el historial en memoria |
| `/session` | Muestra el id de sesión |
| `/help` | Ayuda |
| `/exit`, `/quit` | Salir |

Los permisos `ask` se preguntan por consola (`y/N`).

---

### 4.6 `tui`

Consola full-screen (alt-screen + raw mode + render incremental, sin dependencias).

```
tamnora tui [--provider <id>] [--model <id>] [--dir <path>]
            [--mode agent|plan] [--max-steps <n>]
            [--system <texto>] [--tools <lista>] [--no-tools]
            [--strict | --no-strict] [-y]
```

Atajos:

| Tecla | Acción |
|---|---|
| `enter` | Enviar |
| `↑` / `↓` | Historial |
| `←` / `→` | Mover cursor |
| `home` / `end` | Inicio / fin de la línea |
| `delete` / `backspace` | Borrar |
| `pgup` / `pgdn` | Scroll del transcript |
| `ctrl+l` | Limpiar buffer |
| `ctrl+a` / `ctrl+e` | Inicio / fin (emacs) |
| `ctrl+u` | Borrar la línea (kill-line) |
| `ctrl+c` | Cancelar generación / salir |
| `/salir` `/limpiar` | Salir / limpiar |
| `/modo` `/estricto` | Alternar Plan/Build / alcance estricto |

Detalles:

- **Bracketed paste**: un pegado multilínea entra como un solo texto.
- El header muestra `provider/model`, el `cwd` y `ctx <tokens>` (contexto usado).
- Los permisos `ask` se responden con `y`/`n` en la barra inferior.
- La terminal se restaura en `exit`/`SIGTERM` y ante excepciones.

---

### 4.7 `eval`

Corre un dataset como matriz **tareas × modelos × trials**.

```
tamnora eval <dataset.jsonl> [opciones]
```

| Opción | Descripción |
|---|---|
| `--provider <id>` | Proveedor |
| `--model <id>` | Modelo (repetible para comparar) |
| `--trials <n>` | Repeticiones por tarea/modelo (default 1) |
| `--concurrency <n>` | Tareas en paralelo (default 1) |
| `--judge-model <id>` | Modelo para el scorer `llmJudge` |
| `--dir <path>` | Proyecto |
| `--tools <lista>` / `--no-tools` | Limitar tools |
| `-y, --yes` | Aprobar `ask` |
| `--json` | Salida JSON `{ runId, summary }` |
| `-h, --help` | Ayuda |

Persiste el run en `runs`/`run_results` y devuelve `1` si hubo fallos.

---

### 4.8 `mcp`

Conecta a los servidores MCP de `tamnora.json` y lista tools/recursos/prompts.

```
tamnora mcp [--dir <path>] [--json]
```

Con `--json` devuelve `{ servers: [{ id, name, transport, tools, resources, prompts, error }] }`.

---

### 4.9 `serve`

Consola web en primer plano (alias del bin `tamnora-server`).

```
tamnora serve [--port <n>] [--host <addr>] [--dir <path>] [--static <dir>] [-y]
```

---

### 4.10 `server`

Server como servicio (segundo plano por defecto), con estado en la casa.

```
tamnora server [accion] [opciones]
```

| Acción | Descripción |
|---|---|
| `--init` | Crea/valida la casa y arranca |
| `--start` | Arranca en segundo plano (default) |
| `--reload` | Detiene y arranca aplicando config/código |
| `--stop` | Detiene el server (y sus hijos) |
| `--status` | Estado y URL |
| `--logs [--follow]` | Últimas líneas del log |
| `--stream` / `--foreground` | Primer plano (debug) |

| Opción | Descripción |
|---|---|
| `--port <n>` | Puerto (default: el de `app.json`, 4517) |
| `--host <addr>` | Interfaz (default 127.0.0.1) |
| `--dir <path>` | Workspace del server |
| `--home <path>` | Casa de Tamnora |
| `--no-tunnel` | Desactiva el túnel en `app.json` |
| `--force` | Reconfigura aunque ya exista la casa (pisa `app.json`) |
| `-y, --yes` | Aprobar `ask` |

Al arrancar en segundo plano, lanza un hijo `detached` con `TAMNORA_DETACHED=1`
y espera `runtime.json` (hasta 30 s). El `--port`/`--host` efectivos se
persisten en `app.json`.

---

### 4.11 `user`

Administra el usuario local (v1: uno solo). El hash es **scrypt** con salt y un
`pv` (password version) que invalida sesiones al cambiar la contraseña.

```
tamnora user [show|set|passwd|remove] [--name <n>] [--password <p>] [--home <path>]
```

- Sin args o `show` → muestra el usuario.
- `set` / `passwd` → crea/cambia (si no se pasa `--password` y hay TTY, pide oculto;
  si se deja vacío, genera una).
- `remove` → elimina el usuario (el server deja de pedir login).

Al cambiar el usuario se **detiene** el server; hay que arrancarlo de nuevo.

---

### 4.12 `bridge`

Acceso remoto al server local, con QR en terminal.

```
tamnora bridge [accion] [opciones]
```

| Acción | Descripción |
|---|---|
| `--start` | Abre el acceso en segundo plano + QR (default) |
| `--reload` | Reinicia |
| `--stop` | Cierra (incluida la instancia huérfana) |
| `--status` | Estado y URL |
| `--foreground` / `--stream` | Primer plano (debug) |

| Opción | Descripción |
|---|---|
| `--port <n>` | Puerto local a exponer (default: el del server) |
| `--home <path>` | Casa de Tamnora |
| `--insecure` | Permitir el acceso sin usuario configurado (peligroso) |
| `--verbose` | Reenvía la salida del túnel |

Usa **Tailscale** (VPN privada via `tailscale serve`): entra por loopback, así que
`tunnelState()` lo ignora y los guards locales siguen confiando. Los túneles
públicos (tunnelmole, relay) fueron **retirados**; `tunnelmole` se conserva solo
para `preview`.

Es **independiente** del server: `server --stop` no baja el acceso remoto.

---

### 4.13 `autostart`

Arranque automático del server.

```
tamnora autostart install|remove
```

- Windows: acceso directo `.lnk` en Startup que corre un `.vbs` (sin consola).
- macOS: `~/Library/LaunchAgents/net.tamnora.server.plist` (`RunAtLoad`+`KeepAlive`).
- Linux: `~/.config/systemd/user/tamnora.service` (`systemctl --user enable --now`).

---

### 4.14 `doctor`

Verifica Node, la casa, el puerto y la base.

```
tamnora doctor [--home <path>]
```

Salida con `OK` / `FALTA` por chequeo. Usa el puerto real del server si está
corriendo (`runtime.json`), si no el de `app.json`.

---

### 4.15 `update`

Compara con npm e instala la última versión global.

```
tamnora update [--check] [--yes] [--tag <dist-tag>]
```

- `--check` solo informa.
- `--yes` ejecuta `npm i -g @danieltmn/tamnora@<tag>`.

---

## 5. Core API

Import único: `harness/packages/core/src/index.js` (los paquetes internos lo
reexportan). Aquí se documentan los `exports` con firma, parámetros y retorno.

### 5.1 Entorno — `core/src/env.js`

```js
getEnv(): Record<string, string>
```
Devuelve `process.env` en Node o `{}` en el browser.

```js
envValue(names: string | string[], fallback = ''): string
```
Primer valor definido y no vacío entre los nombres dados.

### 5.2 Agente — `core/src/agent/runAgent.js`

```js
MAX_TOOL_ROUNDS // 0 (sin tope por defecto: corre hasta end_turn)
```

```js
runAgent(opts): Promise<AgentResult>
```

`opts`:

| Campo | Tipo | Default | Descripción |
|---|---|---|---|
| `provider` | object | — | Adaptador de proveedor |
| `config` | object | — | Config resuelta del proveedor |
| `model` | string | — | Id de modelo |
| `messages` | object[] | — | Historial (incluye el system) |
| `tools` | object[] | `[]` | Definiciones OpenAI-schema |
| `execute` | Function | stub | `(name, args, ctx) => Promise<string>` |
| `toolContext` | object | `{}` | Pasa a `execute` |
| `signal` | AbortSignal | — | Cancelación |
| `onEvent` | Function | — | Callback de eventos |
| `maxRounds` | number | `0` | Techo de rondas (`0` = sin límite: sigue hasta `end_turn`) |
| `maxTokens` | number | `0` | Presupuesto de tokens totales (`0` = sin límite) |
| `maxDurationMs` | number | `0` | Presupuesto de tiempo (`0` = sin límite) |
| `repeatLimit` | number | `3` | Repeticiones de una misma llamada antes de frenarla (0 desactiva) |
| `wrapUp` | boolean | `true` | Ronda final sin tools para resumir si se cortó |
| `stallWarnMs` | number | `90000` | Aviso de estancamiento (0 desactiva) |
| `retries` | number | `2` | Reintentos por ronda |
| `retryDelayMs` | number | `500` | Base del backoff |
| `contextTokens` | number | `0` | Presupuesto de contexto (activa `trim`) |

`AgentResult`:

```js
{
  content: string,
  reasoning: string,
  toolCalls: object[],
  messages: object[],       // historial final (working, con tool results)
  rounds: number,
  stopReason: 'end_turn' | 'aborted' | 'max_rounds' | 'no_progress' | 'budget',
  wrappedUp: boolean,       // true si cerró con una ronda final sin tools
  usage: {
    prompt_tokens, completion_tokens, total_tokens,
    last_prompt_tokens, last_completion_tokens
  } | null
}
```

Eventos de `onEvent` (además de `text`/`reasoning`/`tool_calls` del stream):
`stall {seconds}`, `retry {attempt, delayMs, message}`, `trim {trimmed, dropped, tokens}`,
`tool_round {round, toolCalls, content}`, `tool_call {id, name, args}`,
`tool_result {id, name, result}`.

```js
parseToolArguments(call): object
```
Parsea `call.function.arguments` (objeto o string JSON, incluso malformado).

### 5.3 Contexto — `core/src/agent/context.js`

```js
estimateTokens(messages): number
```
Aproximación por caracteres (~4 chars/token).

```js
trimContext(messages, { maxTokens, keepLast = 8 }): { messages, trimmed, dropped }
```
Recorta tool-results viejos y, si hace falta, descarta los grupos más antiguos
sin tocar el system ni los últimos `keepLast`. Devuelve una **copia**.

### 5.4 Modos — `core/src/agent/modes.js`

```js
MODES // { agent, plan }
MODE_IDS // ['agent', 'plan']
resolveMode(id): Mode   // fallback: MODES.agent
```

`plan` limita las tools a solo lectura y agrega guía al system prompt.

El **alcance estricto** vive aparte, en `core/src/agent/scope.js`:

```js
STRICT_SCOPE_PROMPT // directiva "solo lo pedido"
scopeDirective(enabled): string // STRICT_SCOPE_PROMPT o ''
```

### 5.5 Resiliencia — `core/src/providers/resilience.js`

```js
isAbortError(err): boolean
isRetryableError(err): boolean   // 408/409/425/429/5xx y errores de red; nunca Abort
withRetry(fn, { retries = 0, baseDelayMs = 500, maxDelayMs = 8000,
                signal, shouldRetry, onRetry }): Promise<any>
```

### 5.6 Proveedores — `core/src/providers/index.js`

```js
PROVIDERS        // adaptadores (openrouter, presets OpenAI-compatible, openai-compatible, ollama)
PROVIDER_META    // [{ id, label, defaultBaseUrl, requiresKey }]
getProvider(id, customProviders = []): Provider
createCustomProvider(def): Provider          // def: { id, label, baseUrl, models }
resolveProviderRuntime(opts): { provider, config }
listProviderModels(settings): Promise<Model[]>
testProviderConnection(settings): Promise<{ ok, count?, source?, models?, error?, note? }>
streamChat(settings, params): Promise<StreamResult>
```

`resolveProviderRuntime` acepta `{ providerId, apiKey, baseUrl, providerApiKey,
providerBaseUrl, customProviders, siteUrl, siteName }`. OpenRouter toma la key de
`OPENROUTER_API_KEY`/`VITE_OPENROUTER_API_KEY` si no se pasa una.

Adaptadores (`core/src/providers/`):

| Adaptador | id | Endpoint |
|---|---|---|
| `openrouterProvider` | `openrouter` | `https://openrouter.ai/api/v1` |
| `openaiCompatibleProvider` | `openai-compatible` | `.../chat/completions` |
| `ollamaProvider` | `ollama` | `http://localhost:11434/api/chat` (NDJSON) |

Presets OpenAI-compatible (`OPENAI_COMPATIBLE_PRESETS`): `deepseek`, `openai`,
`groq`, `mistral`, `xai`, `together`, `fireworks`, `cerebras`, `perplexity`.

Streaming (`core/src/providers/stream.js`):

```js
providerErrorMessage(payload): string
readOpenAISSE(response, { onEvent }): Promise<{content, reasoning, toolCalls, usage}>
readNDJSON(response, { onEvent }): Promise<{content, reasoning, toolCalls, usage}>
normalizeUsage(raw): { prompt_tokens, completion_tokens, total_tokens } | null
```

`readNDJSON` + `toOllamaMessages(messages)` (en `ollama.js`) normalizan el
formato de imágenes de Ollama.

Helpers (`core/src/providers/utils.js`): `joinUrl`, `authHeaders`,
`providerError` (detecta "modelo sin soporte de tools"), `normalizeModel`,
`sortModels`.

### 5.7 Tools — `core/src/tools/index.js`

```js
createTools({ mcp, ...registryOptions }): { definitions, execute, registry }
```
Combina tools locales + MCP en un solo `{ definitions, execute }`.

```js
createToolRegistry({ root, enabled, permissions = {}, onAsk, yes = false })
  : { root, definitions, names, handles(name), execute(name, args) }
```

```js
TOOL_DEFINITIONS   // esquemas OpenAI
TOOL_NAMES         // ['read','write',...]
DEFAULT_PERMISSIONS
evaluatePermission(name, args = {}, permissions = {}): 'allow'|'ask'|'deny'
resolveInRoot(root, input): string     // guarda anti-escape
toRel(root, absolute): string
globToRegExp(glob), walkFiles(root, { ignores }), DEFAULT_IGNORES
diffLines(oldText, newText, { context = 3, maxLines = 200 }): string
```

Ver [6. Tools locales](#6-tools-locales) para el detalle de cada tool.

### 5.8 Configuración — `core/src/config/`

```js
// config/index.js
DEFAULT_CONFIG
STATE_DIR                     // '.tamnora'
databasePath(cwd = process.cwd()): string
loadConfig(cwd = process.cwd()): Promise<Config>
loadInstructions(cwd = process.cwd(), files = ['AGENTS.md']): Promise<string>
resolveModel(config, override): string
resolveProvider(config, override): string
```

```js
// config/home.js
DIR_NAME  // '.tamnora'
setHome(dir)                  // override programático
homeDir(), homePath(...parts)
appConfigPath(), databaseFile(), runtimePath(), pidPath(), logsDir()
serverLogPath(), bridgeLogPath(), bridgeStatePath()
ensureHome(), homeExists()
migrateLegacyDb(cwd = process.cwd()): string
```

```js
// config/app.js
DEFAULT_APP     // { port: 4517, host: '127.0.0.1', tunnel: { provider: 'tailscale', domain: '' }, authSecret: '', user: null }
randomToken(bytes = 32): string
readApp(), writeApp(app), ensureApp()
```

```js
// config/identity.js
hashPassword(password): { algo, salt, hash, keylen }
verifyPassword(password, stored): boolean
userValidName(name): boolean            // /^[A-Za-z0-9._-]{1,32}$/
makeUser(name, password, prev = null): User
```

```js
// config/providers.js
composeProviderSettings({ providerId, stored = {}, config = {}, customProviders = [] }): Settings
```

```js
// config/secrets.js
resolveApiKey(value, env = getEnv()): string   // "env:VAR" → getEnv()["VAR"]
resolveEnvMap(map, env = getEnv()): object      // resuelve cada valor "env:VAR"
```

```js
// redact.js (core/src/redact.js)
redactSecrets(text): string     // tapa valores de variables sensibles y patrones de tokens (sk-…, ghp-…, npm_…)
redactDeep(value): any          // recursivo sobre strings de objetos/arrays
maskSecret(value): string       // clave enmascarada para mostrar (apiKeyHint)
maskEnv(env): object            // env con valores enmascarados (/api/mcp)
REDACTED                        // marcador de reemplazo
```

### 5.9 Almacenamiento — `core/src/storage/sqlite.js`

```js
openDatabase(file): DatabaseSync
class Store { constructor(file); ... }
```

Ver [10. Almacenamiento (SQLite)](#10-almacenamiento-sqlite).

### 5.10 Evaluación — `core/src/eval/`

```js
loadDataset(file): Promise<Task[]>            // JSON array / { tasks } / JSONL
createTaskWorkspace(task, { rootDir, parentDir })
  : Promise<{ dir, parent, cleanup }>
normalizeExpect(expect): ScorerSpec[]
runTask(task, { env, onEvent, signal, execute }): Promise<AgentResult>
resolveApiKey(value, env = {}): string        // vive en config/secrets.js (re-export); soporta "env:VAR"
runDataset(opts): Promise<Result[]>
extractToolCalls(messages = []): { name, args }[]
runScorers(task, ctx, scorerNames = DEFAULT_SCORER_NAMES)
validateSchema(value, schema): { valid, errors }
extractJson(text): { value } | { error }
createJudge({ providerId, model, baseUrl, apiKey }): Function | null
summarize(results): { total, passed, errors, durationMs, models, scorers }
```

Ver [11. Evaluación](#11-evaluación).

### 5.11 Memoria — `core/src/memory/index.js`

Memoria durable por proyecto en `<cwd>/.tamnora/memory/` (`MEMORY.md` índice +
un archivo por tema).

```js
memoryRoot(cwd): string
memoryIndexPath(cwd): string
memorySlug(value): string
isMemoryTopic(name): boolean
readMemoryIndex(cwd): string                    // acotado (200 líneas / 25 KB)
listMemoryTopics(cwd): { name, title, summary, bytes, mtime }[]
readMemoryTopic(cwd, name): { name, title, body, truncated } | null
writeMemory(cwd, { topic, title, content }): Promise<{ name, title }>
writeMemoryIndex(cwd, content): Promise<void>   // reemplaza MEMORY.md
deleteMemory(cwd, name): Promise<boolean>
searchMemory(cwd, query): { name, title, snippet }[]
memoryPrompt(cwd): string                       // bloque para el system prompt
```

### 5.12 Reglas por path — `core/src/rules/index.js`

```js
parseRuleMarkdown(text, fallbackId): { name, paths, body }
loadRules(root, patterns): Promise<Rule[]>      // globs (default .tamnora/rules/*.md)
staticRules(rules): Rule[]                      // sin paths (van siempre al prompt)
pathRules(rules): Rule[]                        // con paths (contextuales)
ruleMatchesPath(rule, relPath): boolean
rulesForPath(rules, relPath): Rule[]
buildStaticRulesBlock(rules): string
buildPathRulesBlock(rules, relPath): string
```

### 5.13 Programación — `core/src/schedule/cron.js`

```js
parseScheduleSpec(spec): { type, ... } | null   // every N m|h, hourly, daily HH:MM, cron (5 campos)
parseCronFields(parts): object | null
nextRun(parsed, from): number | null
nextRunFor(spec, from): number | null
```

### 5.14 Hooks y plugins — `core/src/hooks/`, `core/src/plugins/`

```js
loadHooks(cwd, patterns): Promise<{ id, events, path }[]>
normalizeHookModule(mod, id): { id, events } | null
loadPlugins(cwd, patterns): Promise<{ id, tools, path }[]>
normalizePlugin(mod, id): { id, tools } | null
```

### 5.15 Compactación y caché — `core/src/agent/compact.js`, `core/src/providers/cache.js`

```js
liveHistory(history, summaryCursor): Message[]
planCompaction(live, { contextTokens, threshold, keepLast }): { toSummarize, cursor } | null
COMPACT_INSTRUCTION, SUMMARY_INSTRUCTION
applyPromptCache(messages, tools, capability): { messages, tools }
promptCacheKey(messages): string
```

---

## 6. Tools locales

Definiciones en `core/src/tools/schema.js`; ejecutores en
`core/src/tools/executors.js`. Todas las rutas son relativas al `root` del
workspace y confinadas por `resolveInRoot` (rechaza `..`, rutas absolutas
externas y cambios de unidad).

| Tool | Parámetros | Permiso default | Qué hace |
|---|---|---|---|
| `read` | `path`, `offset?`, `limit?` | `allow` | Lee un archivo (máx. 2000 líneas), con números de línea |
| `write` | `path`, `content` | `ask` | Crea/sobrescribe; crea directorios padre; devuelve diff |
| `edit` | `path`, `oldString`, `newString`, `replaceAll?` | `ask` | Reemplazo exacto; exige unicidad salvo `replaceAll`; devuelve diff |
| `list` | `path?` | `allow` | Lista un directorio (máx. 500 entradas) |
| `glob` | `pattern`, `path?` | `allow` | Archivos por patrón (`**`, `*`, `?`); máx. 500 |
| `grep` | `pattern`, `include?`, `path?` | `allow` | Regex (case-insensitive) `archivo:línea`; máx. 300 |
| `bash` | `command`, `timeout?` | `ask` | Comando en el root (timeout 1–300 s, output cap 100 KB) |
| `fetch_url` | `url`, `maxLength?`, `raw?` | `allow` | GET http(s); convierte HTML→texto, bloquea hosts privados, detecta Cloudflare/JS; `raw` devuelve el cuerpo original |
| `git_status` | — | `allow` | `git status --short --branch` |
| `git_diff` | `path?`, `staged?`, `ref?` | `allow` | Diff (unstaged/staged/ref) |
| `git_log` | `limit?` | `allow` | Últimos commits (`--oneline`), máx. 200 |
| `git_commit` | `message`, `files?` | `ask` | `git add` opcional + `commit`; **no** hace push |

Además, el server expone **tools de administración** (no confinadas al workspace):
`memory` (memoria del proyecto: `read`/`write`/`search`/`list`; `write` = `ask`),
`skill` (cargar el cuerpo de una skill), `list_mcp`/`install_mcp`/`remove_mcp` y
`list_skills`/`install_skill`. Los **plugins** locales agregan tools propias como
`plugin__<plugin>__<tool>` (default `ask`).

Funciones exportadas por `executors.js`:

```js
readTool(root, { path, offset, limit })
writeTool(root, { path, content })
editTool(root, { path, oldString, newString, replaceAll })
listTool(root, { path })
globTool(root, { pattern, path })
grepTool(root, { pattern, include, path })
bashTool(root, { command, timeout })
fetchUrlTool(root, { url, maxLength, raw })
gitStatusTool(root)
gitDiffTool(root, { path, staged, ref })
gitLogTool(root, { limit })
gitCommitTool(root, { message, files })
EXECUTORS  // { read, write, edit, list, glob, grep, bash, fetch_url, git_status, git_diff, git_log, git_commit }
```

### Permisos

`evaluatePermission(name, args, permissions)`:

- El valor por tool puede ser un string (`allow`/`ask`/`deny`) o un **objeto de
  patrones** → decisión. La clave `*` es el fallback.
- El "subject" del patrón: `bash` → `command`; `git_commit` → `message`; `fetch_url` → `url`; resto → `path`.

```jsonc
// tamnora.json
{
  "permissions": {
    "write": "allow",
    "bash": {
      "git *": "allow",
      "npm *": "allow",
      "*": "deny"
    }
  }
}
```

En headless, `ask` se **deniega** salvo `--yes`. En el REPL/TUI, `ask` se
pregunta; en el server, se emite un evento SSE `permission`.

---

## 7. Proveedores

### Resolución de provider/model

El CLI usa `resolveCliProvider(store, config, { provider, model })`, que mezcla:
`settings` (SQLite) → `providers` guardados (SQLite) → `tamnora.json`.

```js
// cli/src/lib/runtime.js
resolveCliProvider(store, config, { provider, model })
  : { providerId, model, baseUrl, apiKey, settings }
```

El server usa `ctx.providerSettings(id)`, `ctx.apiKeyFor(id)`,
`ctx.effectiveProviderId()` y `ctx.effectiveModel()`.

Las API keys se guardan por proveedor y soportan el prefijo `env:VAR`; al cliente
se le devuelve **enmascarada** (`apiKeyHint`).

---

## 8. Resiliencia y contexto

- **Agente autónomo**: `runAgent` sigue hasta que el modelo deja de pedir tools
  (`stopReason: 'end_turn'`); no hay tope fijo de rondas. Los frenos son el guard
  de **no-progreso** (una llamada `name+args` repetida `repeatLimit` veces, default
  3, deja de ejecutarse; 2 rondas sin llamadas nuevas → `no_progress`) y los
  presupuestos opcionales `maxTokens` / `maxDurationMs` (`budget`). Al cortar, una
  **ronda final** sin tools pide un resumen (`wrappedUp: true`). La consola ofrece
  el botón **Continuar** cuando `continuable` es true.
- **Reintentos**: `runAgent` reintenta cada ronda con backoff exponencial +
  jitter ante errores transitorios (429/5xx/red), **solo si la ronda no emitió
  contenido**. Emite `retry {attempt, delayMs, message}`.
- **Cancelación**: `AbortSignal`. Cancela entre rondas y entre tools; completa
  los `tool_call` pendientes con "Cancelado por el usuario." para mantener el
  historial consistente.
- **Stall watchdog**: si no hay actividad por `stallWarnMs` (default 90 s) emite
  `stall {seconds}` (una sola vez por ronda).
- **Contexto**: si `contextTokens > 0`, antes de cada ronda se recorta una
  **copia** con `trimContext` y se emite `trim {trimmed, dropped, tokens}`. El
  historial persistido (`working`) queda completo.

---

## 9. MCP (Model Context Protocol)

JSON-RPC 2.0 sobre HTTP (Streamable) y stdio.

```js
// core/src/mcp/index.js
mcpTransport(server): 'stdio' | 'http'
connectMcpServer(server, opts): Promise<Session>
connectMcpHttpServer(server, { signal })
connectMcpStdioServer(server, { signal, timeout = 30000 })
buildMcpRegistry(servers, { signal })
  : { definitions, sessions, errors, resources, prompts,
      handles(name), call(name, args), close() }
```

```js
// core/src/mcp/common.js
PROTOCOL_VERSION // '2025-06-18'
CLIENT_INFO      // { name: 'tamnora', version: '1.0.0' }
qualifiedToolName(serverId, toolName): string   // mcp__<server>__<tool> (max 64)
mcpToolToDefinition(tool, server, qualifiedName): Definition
mcpResultToText(result), mcpResourceToText(result), mcpPromptToText(result)
formatResources(resources), formatPrompts(prompts)
```

### Sesión

Ambos transportes devuelven un objeto con: `server`, `transport`,
`capabilities`, `tools`, `resources`, `prompts`, `alive()`, `callTool(name,args)`,
`refreshTools()`, `listResources()`, `readResource(uri)`, `listPrompts()`,
`getPrompt(name,args)` y `close()`.

### Registry

`buildMcpRegistry`:

- Conecta los servidores con `enabled !== false` en paralelo; los fallos van a
  `errors` (no lanzan).
- Expone cada tool como `mcp__<server>__<tool>`.
- Si el server anuncia `resources`/`prompts`, agrega tools sintéticas
  `list_resources`, `read_resource`, `list_prompts`, `get_prompt`.
- **Reconecta** una sesión stdio muerta antes de usarla.
- `notifications/tools/list_changed` marca la lista como vieja → `refreshTools()`.

### Configuración

```jsonc
// tamnora.json -> mcp[]
{
  "id": "echo",
  "name": "Echo (demo stdio)",
  "type": "stdio",                       // o { "url": "..." } para HTTP
  "command": "node",
  "args": ["harness/scripts/mcp-echo-server.mjs"],
  "env": {},                             // opcional; soporta "env:VAR" para secretos
  "inheritEnv": false,                   // opcional; true hereda process.env (solo confiable)
  "cwd": ".",                            // opcional
  "shell": false,                        // opcional (Windows)
  "enabled": true
}
```

- **Entorno confinado**: por defecto el MCP stdio **no hereda `process.env`**; solo
  recibe un baseline seguro (`PATH`, `HOME`, `TEMP`, ...) más `env` resuelto con
  `env:VAR`. `inheritEnv: true` es para servidores de confianza. `/api/mcp` devuelve
  el `env` enmascarado (`maskEnv`).
- **Redacción**: los resultados MCP pasan por `redactSecrets`, que tapa valores de
  variables sensibles y patrones de tokens. No pases credenciales como argumentos de
  tools: declaralas en `env`.

En Windows, comandos "pelados" (`npx`, `uvx`) se lanzan con shell; los ejecutables
reales (`node`, `deno`, `bun`, `python`, `php`) y las rutas absolutas, sin shell.

---

## 10. Almacenamiento (SQLite)

`openDatabase(file)` abre/crea la base (WAL) y aplica el esquema. Archivo
`:memory:` o `null` crea una base en memoria.

### Esquema

| Tabla | Columnas |
|---|---|
| `sessions` | `id, title, provider, model, cwd, created_at, updated_at, meta` |
| `messages` | `id, session_id, role, content, tool_calls, tool_call_id, name, mode, agent_id, tokens_in, tokens_out, created_at` |
| `session_events` | `id (cursor), session_id, agent_id, type, data, created_at` (run log para reconexión) |
| `agents` | `id, session_id, parent_agent_id, kind, title, status, model, summary, created_at, updated_at` |
| `runs` | `id, dataset, config, status, created_at, finished_at, summary` |
| `run_results` | `id, run_id, task_id, model, trial, output, score, passed, trace, duration_ms, tokens_in, tokens_out, cost, artifacts_dir, created_at` |
| `mcp_servers` | `id, name, transport, command, url, enabled, config` |
| `schedules` | `id, name, type, spec, payload, cwd, enabled, last_run, last_status, next_run, created_at, updated_at` |
| `providers` | `id, label, base_url, api_key, models, requires_key, custom, enabled, updated_at` |
| `settings` | `key, value` (JSON) |

### `class Store`

```js
new Store(file)
close()

// Sesiones
createSession({ title, provider, model, cwd, meta }): string   // id
touchSession(id, { provider, model, title, meta })
getSession(id): Session | null
listSessions(limit = 20): Session[]
latestSession(): Session | null
searchSessions(query, limit = 20): Session[]
deleteSession(id)

// Mensajes
addMessage(sessionId, message): string
addMessages(sessionId, messages)
getMessages(sessionId): Message[]
clearMessages(sessionId)
deleteMessagesFrom(sessionId, messageId): number
sessionTokens(sessionId): { in, out }
searchMessages(query, limit = 30): MessageMatch[]

// Runs (evaluación)
createRun({ dataset, config }): string
finishRun(id, { status, summary })
getRun(id), listRuns(limit = 20)
addRunResult(result): string
getRunResults(runId)

// MCP
listMcpServers(), saveMcpServer(server), deleteMcpServer(id)

// Providers
listProviders(), getProvider(id), saveProvider(provider), deleteProvider(id)

// Schedules (tareas programadas)
listSchedules(), getSchedule(id), saveSchedule(schedule), deleteSchedule(id)
setScheduleEnabled(id, enabled), markScheduleRun(id, { status, nextRun })
dueSchedules(at = Date.now()): Schedule[]

// Settings (key/value JSON)
getSetting(key, fallback = null)
setSetting(key, value): value
allSettings(): object
```

Claves de `settings` usadas: `activeProvider`, `activeModel`, `activeMode`,
`strictScope`, `maxRounds`, `maxTokens`, `maxDurationMs`, `defaultCwd`,
`maxOutputTokens`, `disabledSkills` y `scheduleSession:<id>` (sesión de una tarea).

---

## 11. Evaluación

### Dataset

`loadDataset(file)` acepta:

- Un array JSON de tareas.
- Un objeto `{ tasks: [...] }` o una tarea única.
- **JSONL** (una tarea por línea).

### Tarea

```jsonc
{
  "id": "crear-saludo",
  "input": "crea hola.txt con hola mundo",
  "provider": "ollama",
  "model": "llama3",
  "baseUrl": "http://127.0.0.1:11434",
  "apiKey": "env:MI_KEY",
  "systemPrompt": "Sos un agente.",
  "maxRounds": 6,
  "fixture": "fixtures/proyecto",     // se copia al workspace aislado
  "keepWorkspace": false,
  "tools": [ /* definiciones OpenAI-schema extra */ ],
  "mcpServers": [ /* igual que tamnora.json -> mcp */ ],
  "toolContext": {},
  "expect": [ /* scorers */ ]
}
```

`createTaskWorkspace(task, { rootDir, parentDir })` crea un workspace temporal
con `mkdtemp`, copia `fixture` si existe y devuelve `{ dir, parent, cleanup }`.

### Scorers

`expect` acepta string, objeto o lista. Shorthands → scorer:

| Shorthand | Scorer | Campos |
|---|---|---|
| string | `contains` | `value` |
| `contains` | `contains` | `value`, `caseSensitive?` |
| `equals` | `exact` | `value`, `caseSensitive?` |
| `regex` | `regex` | `pattern`, `flags?` |
| `jsonSchema` | `jsonSchema` | `schema` |
| `toolCalled` | `toolCalled` | `name`, `argsContains?` |
| `fileExists` | `fileExists` | `path` |
| `fileContains` | `fileContains` | `path`, `value` |
| `script` | `script` | `command`, `exit?`, `timeout?` |
| `llmJudge` | `llmJudge` | `criteria` |

```jsonc
{ "expect": [
  { "toolCalled": "write" },
  { "fileContains": { "path": "hola.txt", "value": "hola mundo" } }
] }
```

`runScorers(task, ctx, scorerNames?)` evalúa todos los specs y devuelve
`{ passed, score, details }`; `score` es la fracción de scorers aprobados.
`ctx` es `{ output, toolCalls, workspaceDir, input, judge }`.

Helpers: `extractJson(text)` (tolera bloques ```json), `validateSchema(value,
schema)` (type/required/properties/items/enum), `SCORERS`,
`DEFAULT_SCORER_NAMES`.

### Juez LLM

`createJudge({ providerId, model, baseUrl, apiKey })` devuelve una función que
pide al modelo `{ "passed": boolean, "reason": string }`; devuelve `null` si no
hay `model`.

### Runner

```js
runDataset({
  tasks, models, providerId, baseUrl, apiKey, systemPrompt,
  rootDir, trials = 1, concurrency = 1, enabledTools, permissions,
  yes = false, judge, store, runId, onProgress, signal
}): Promise<Result[]>
```

Cada job (tarea × modelo × trial) corre en un workspace aislado, con las tools
locales confinadas. `onProgress(entry)` recibe cada resultado.

`Result`:

```js
{
  runId, taskId, model, trial, output, passed, score,
  durationMs, error, toolCalls,
  trace: { rounds, stopReason, scorers, error }
}
```

### Resumen

`summarize(results)` → `{ total, passed, errors, durationMs, models, scorers }`
con `passRate` por modelo y por scorer.

---

## 12. Servidor HTTP y consola web

### `createTamnoraServer(opts)`

```js
createTamnoraServer({
  cwd = process.cwd(),
  host, port,
  staticDir,          // override del directorio de la consola
  resolveProvider,    // inyección (tests)
  yes = false,        // auto-aprobar "ask"
  loadMcp = true,
  dbPath,             // override de la base (tests)
}): Promise<{
  server, config, store, ctx, listen, close, staticDir
}>
```

No escucha hasta llamar `listen({ port, host })` (útil con `port: 0` en tests).
`close()` cancela aprobaciones pendientes, cierra MCP, la base y el server.

### Autenticación

- Si hay usuario en `app.json`, **toda** `/api/*` pide sesión, salvo
  `/api/health`, `/api/auth/me` y `/api/auth/login`.
- Cookie de sesión firmada HMAC (`tamnora_session`, HttpOnly, SameSite=Lax,
  `Secure` si `isSecure`), **stateless** con expiración (7 días) y `pv`.
- CSRF: el token se entrega en `/api/auth/me` y se reenvía en `x-csrf` en las
  mutaciones (no-GET).
- Lockout: 5 intentos fallidos → bloqueo 15 min por `ip|usuario`.

Helpers exportados por `server/src/auth.js`: `parseCookies`, `readSession`,
`startSession`, `endSession`, `requireLogin`, `requireCsrf`,
`loginLockRemaining`, `loginRecordFailure`, `loginClear`.

### Endpoints

| Método | Ruta | Entrada | Salida |
|---|---|---|---|
| GET | `/api/health` | — | `{ ok, name, cwd, home, tamnoraHome, version }` |
| GET | `/api/auth/me` | — | `{ enabled, authenticated, user, csrf }` |
| POST | `/api/auth/login` | `{ username, password }` | `{ ok, enabled, user, csrf }` |
| POST | `/api/auth/logout` | — | `{ ok }` |
| GET | `/api/sessions` | — | `{ sessions }` |
| POST | `/api/sessions` | `{ title?, provider?, model?, cwd?, goal? }` | `{ session }` |
| GET | `/api/sessions/:id` | — | `{ session, tokens, messages }` |
| PUT | `/api/sessions/:id` | `{ title?, goal? }` | `{ session }` |
| DELETE | `/api/sessions/:id/messages` | — | `{ ok }` |
| POST | `/api/sessions/:id/truncate` | `{ fromId }` | `{ ok, removed }` |
| POST | `/api/sessions/:id/compact` | — | `{ summary, messages }` |
| POST | `/api/sessions/:id/summary` | — | `{ summary }` (no toca el historial) |
| GET | `/api/sessions/:id/checkpoints` | — | `{ turns }` (turnos con checkpoint, para deshacer) |
| POST | `/api/sessions/:id/rewind` | `{ turn }` | `{ ok, restored, removed, files }` (restaura archivos + trunca) |
| DELETE | `/api/sessions/:id` | — | `{ ok }` |
| GET | `/api/search` | `?q=&limit=` | `{ sessions, messages }` |
| GET | `/api/providers` | — | `{ providers, active }` |
| PUT | `/api/providers/:id` | `{ label?, baseUrl?, apiKey?, models?, ... }` | `{ providers, active }` |
| DELETE | `/api/providers/:id` | — | `{ providers, active }` |
| POST | `/api/providers/:id/test` | — | `{ provider, ok, count?, source?, error? }` |
| GET | `/api/models` | `?provider=&baseUrl=` | `{ provider, models, cached, stale? }` |
| GET | `/api/modes` | — | `{ modes }` |
| GET | `/api/settings` | — | `{ settings }` |
| PUT | `/api/settings` | `{ provider?, model?, mode?, strictScope?, maxRounds?, maxTokens?, maxDurationMs?, maxOutputTokens? }` | `{ settings }` |
| GET | `/api/memory` | — | `{ root, index, topics }` (memoria del proyecto) |
| PUT | `/api/memory` | `{ index }` | `{ root, index, topics }` (reemplaza el índice) |
| GET/PUT/DELETE | `/api/memory/:name` | `{ title?, body? }` | `{ topic }` / `{ root, index, topics }` |
| GET | `/api/schedules` | — | `{ schedules }` |
| POST | `/api/schedules` | `{ id?, name?, type, spec, prompt?/command?, args?, cwd?, enabled? }` | `{ schedule }` |
| PUT/DELETE | `/api/schedules/:id` | igual que POST / — | `{ schedule }` / `{ schedules }` |
| POST | `/api/schedules/:id/toggle`, `/api/schedules/:id/run` | — | `{ enabled, schedule }` / `{ ok, result, schedule }` |
| GET | `/api/hooks`, `/api/plugins` | — | `{ hooks }` / `{ plugins }` (locales, solo lectura) |
| GET | `/api/mcp` | `?connect=1` | `{ servers }` |
| GET | `/api/folders` | `?path=` (solo loopback) | `{ path, parent, dirs }` |
| POST | `/api/folders` | `{ parent, name }` (solo loopback) | `{ path }` |
| GET | `/api/files` | `?root=&path=` (solo loopback) | `{ root, path, entries }` |
| GET | `/api/files/content` | `?root=&path=` (solo loopback) | `{ path, size, content }` |
| POST | `/api/permissions/:askId` | `{ allow, scope? }` | `{ ok, allow, scope }` |
| POST | `/api/chat` | `{ input, images?, sessionId?, provider?, model?, mode?, cwd?, tools?, maxRounds?, maxTokens?, maxDurationMs?, contextTokens?, yes? }` | **SSE** |
| POST | `/api/sessions/:id/stop` | — | `{ ok, stopped }` (aborta el run: corta el stream del modelo, mata las tools en curso y deniega los permisos pendientes) |
| GET | `/api/sessions/:id/stream` | `?from=<cursor>` o `Last-Event-ID` | **SSE** de reconexión (`resumed`, `idle`) |
| GET | `/api/sessions/:id/agents` | — | `{ agents }` (subagentes y su resumen) |
| GET | `/api/sessions/:id/tool-result` | `?callId=` | `{ callId, name, content }` (resultado completo) |
| POST | `/api/eval` | `{ tasks?/dataset?, models/model, provider?, trials?, concurrency?, tools?, judgeModel?, yes? }` | **SSE** |
| GET | `/api/runs` | — | `{ runs }` |
| GET | `/api/runs/:id` | — | `{ run, results }` |
| GET | `/` | — | consola web (estática) |

### SSE — chat

`POST /api/chat` emite frames `event:`/`data:`. El cliente usa `fetch` +
`ReadableStream` (no `EventSource`).

| Evento | Payload |
|---|---|
| `start` | `{ sessionId, provider, model, mode, cwd }` |
| `user` | `{ content }` |
| `text` | `{ delta, full }` (throttle 300 ms) |
| `reasoning` | `{ delta, full }` |
| `stall` | `{ seconds }` |
| `retry` | `{ attempt, delayMs, message }` |
| `trim` | `{ trimmed, dropped, tokens }` |
| `tools` | `{ toolCalls }` |
| `tool_call` | `{ id, name, args, summary, agentId? }` |
| `tool_result` | `{ id, name, preview, truncated, failed, agentId? }` (preview corto; el completo via `tool-result`) |
| `agent_start` | `{ agentId, description, mode, model }` |
| `agent_end` | `{ agentId, status, content, rounds?, tokens? }` |
| `permission` | `{ askId, sessionId, name, args }` |
| `permission_resolved` | `{ askId, allow }` |
| `warning` | `{ message }` |
| `repeat` | `{ name, count }` (llamada repetida: no se re-ejecuta) |
| `compacted` | `{ summarized, contextTokens }` (auto-compactación) |
| `advice` | `{ text, kind, say }` (asesor) |
| `done` | `{ sessionId, content, rounds, stopReason, tokens, continuable? }` |
| `aborted` | `{}` |
| `error` | `{ message }` |

Para aprobar una tool: `POST /api/permissions/:askId { allow, scope: 'once'|'session' }`.

Cada frame SSE lleva `id:` (cursor). Los eventos se persisten en `session_events`
(`runManager.js`): desconectar el cliente no cancela el run, y
`GET /api/sessions/:id/stream?from=<cursor>` reproduce el turno y sigue en vivo.
La consola reconecta sola (`attachRun`). Las tools de lectura salen colapsadas y
mandan un `preview`; el resultado completo se pide a `tool-result?callId=`. La tool
`task` delega en un subagente (eventos con `agentId`, anidados en la consola).

### Canales de mensajería

`server/src/lib/channels/` define la interfaz (`stop`, `notify`) e implementa
**Telegram** (long polling): texto, imágenes, notas de voz (transcripción) y
aprobaciones con botones inline. Los runs de una sesión vinculada a un chat
(setting `telegram:session:<id>`) avisan al canal (`notify`).

### SSE — eval

| Evento | Payload |
|---|---|
| `run` | `{ runId, total }` |
| `result` | resultado individual |
| `summary` | `{ runId, summary }` |
| `aborted` | `{}` |
| `error` | `{ message }` |

### Helpers HTTP

```js
// server/src/lib/http.js
sendJson(res, status, body)
sendError(res, status, message)
readJson(req, { limit = 8 MiB }): Promise<object>
openSse(req, res): { event(name, data), comment(text), close(), closed }
```

### Consola web (`server/public/`)

App vanilla JS sin build:

- `index.html`, `styles.css`, `app.js`.
- `markdown.js` (render seguro de Markdown): `escapeHtml`, `highlight(code, lang)`,
  `renderMarkdown(text)`.
- `landing/` (login).

Funciones destacadas del front-end:

- Temas (`paper`/`dark`), pestañas de sesión, paneles redimensionables,
  explorador de archivos, drawer responsive en móvil.
- Markdown seguro con **tablas** (`|` con encabezado y alineación `:--`/`:-:`/`--:`,
  celdas saneadas) y colorizado de código.
- **Saltos de scroll** flotantes (ir al inicio/final del turno) que aparecen solo
  cuando hay contenido para desplazar.
- Acciones por mensaje agrupadas en un menú `⋮`: copiar, editar, regenerar y
  borrar desde ese punto (`POST /api/sessions/:id/truncate`).
- Indicador de "pensando/trabajando" único en el pie (`#sb-activity`) para la
  sesión activa.
- Command palette + búsqueda global (`Ctrl/Cmd+K`, `GET /api/search`).
- Ajustes en modal/pestañas (Agente · Sesiones · MCP · Skills · Telegram · Límites).
- Diff coloreado para `write`/`edit`.

Claves de `localStorage`: `tamnora-console-theme`, `tamnora-open-tabs`,
`tamnora-panel-widths`, `tamnora-sidebar-open`, `tamnora-collapsed-groups`,
`tamnora-explorer-open`.

---

## 13. Configuración y entorno

### `tamnora.json` (por proyecto)

```jsonc
{
  "provider": "openrouter",
  "model": "meta-llama/llama-3.3-8b-instruct:free",
  "instructions": ["AGENTS.md"],
  "maxRounds": 0,                    // 0 = sin límite (frena por no-progreso/budget)
  "maxTokens": 0,                    // presupuesto opcional de tokens
  "maxDurationMs": 0,                // presupuesto opcional de tiempo
  "maxOutputTokens": 0,              // max_tokens por ronda (0 = default del proveedor)
  "promptCaching": false,            // cache_control (Anthropic) / prompt_cache_key (OpenAI)
  "skills": { "mode": "lazy" },      // lazy (índice + tool skill) | eager (body en el prompt)
  "compact": { "enabled": true, "threshold": 0.75, "keepLast": 8 },
  "rules": [".tamnora/rules/*.md"],  // reglas por path (frontmatter paths:)
  "memory": { "enabled": true },     // inyecta la memoria del proyecto en el prompt
  "hooks": [],                       // patrones .mjs; sin esto no se ejecuta nada
  "plugins": [],                     // patrones .mjs; sin esto no se ejecuta nada
  "tools": [],                       // [] = todas
  "permissions": {},                 // allow|ask|deny o mapa de patrones
  "mcp": [],
  "server": { "host": "127.0.0.1", "port": 4517 }
}
```

Ver `harness/tamnora.example.json`.

### `app.json` (casa)

```jsonc
{
  "port": 4517,
  "host": "127.0.0.1",
  "tunnel": { "provider": "tailscale", "domain": "" },
  "authSecret": "<random>",
  "user": { "name": "…", "password": { "algo": "scrypt", "salt": "…", "hash": "…", "keylen": 64 }, "pv": 1, "created": "…", "updated": "…" }
}
```

Además guarda los ajustes de la consola: `profile` (perfil del usuario), `advisor`
(con `provider`/`model` propios opcionales), `tts`, `transcribe`, `telegram`
(token, chats, notify) y `defaultCwd` (carpeta predeterminada de nuevas sesiones).

### Variables de entorno

| Variable | Uso |
|---|---|
| `TAMNORA_HOME` | Casa de Tamnora |
| `TAMNORA_DB` | Ruta de la base SQLite (override) |
| `TAMNORA_DETACHED` | Marca el hijo del daemon |
| `TAMNORA_BRIDGE_CHILD` | Marca el hijo del bridge |
| `OPENROUTER_API_KEY` / `VITE_OPENROUTER_API_KEY` | Key de OpenRouter |
| `SITE_URL` / `VITE_SITE_URL`, `SITE_NAME` / `VITE_SITE_NAME` | Metadatos OpenRouter |
| `NO_COLOR` | Deshabilita color |
| `APPDATA`, `XDG_CONFIG_HOME` | Ubicación de datos del sistema |

Las API keys se referencian como `env:VAR` en `settings`/tareas; nunca se
hardcodean ni se commitean.

---

## 14. Desarrollo, tests y release

### Scripts de la raíz

```bash
pnpm tamnora <cmd>   # CLI/TUI (por path; cwd = raíz)
pnpm serve           # consola web
pnpm mock            # proveedor local de prueba (puerto 8790)
pnpm test            # tests (node:test)
pnpm lint            # ESLint
```

### Scripts de demo

- `harness/scripts/mock-provider.mjs [--port 8790]`: proveedor OpenAI-compatible
  + Ollama. Comandos:
  - `crea <archivo> con <texto>` → tool `write`.
  - `eco <texto>` → tool MCP `echo` (si está disponible).
  - Cualquier otra cosa → `Echo: <prompt>`.
- `harness/scripts/mcp-echo-server.mjs`: MCP stdio con tools `echo` y `add`,
  recurso `echo://welcome` y prompt `saludo` (arg `nombre`).

### Release (solo el dueño)

```bash
node scripts/release.mjs <patch|minor|major|prerelease|X.Y.Z> [opciones]
```

Actualiza `package.json` + `CHANGELOG.md`, commitea `chore(release): vX.Y.Z`,
taggea, hace push y `npm publish`.

| Opción | Descripción |
|---|---|
| `--preid <id>` | Identificador de prerelease (default `beta`) |
| `--tag <name>` | dist-tag de npm |
| `--notes "<txt>"` | Notas del changelog |
| `--dry-run` | Muestra el plan sin ejecutar |
| `--skip-tests` | No corre `npm test` |
| `--no-push` | Commit/tag locales, sin push |
| `--yes` | Sin confirmación |

---

## 15. Recetas end-to-end

### 15.1 Probar sin red (mock)

```bash
# Terminal 1
pnpm mock

# Terminal 2
pnpm tamnora run "crea saludo.txt con hola mundo" \
  --provider openai-compatible \
  --model mock-agent \
  --base-url http://127.0.0.1:8790/v1   # (via Ajustes) o variable de proveedor
```

### 15.2 MCP de demo

```jsonc
// tamnora.json
{
  "mcp": [
    { "id": "echo", "type": "stdio", "command": "node", "args": ["harness/scripts/mcp-echo-server.mjs"], "enabled": true }
  ]
}
```

```bash
tamnora mcp
tamnora run "eco hola"
```

### 15.3 Server + acceso remoto + celular

```bash
# Requisito (recomendado): Tailscale instalado y logueado en la PC y el celu
tamnora user --name yo --password unaClaveLarga
tamnora server --init
tamnora bridge --start          # proveedor tailscale (default)
# escanear el QR (o abrir https://<pc>.<tailnet>.ts.net) → login
```

Los túneles públicos (tunnelmole, relay) fueron **retirados**; el acceso remoto
requiere Tailscale.

### 15.4 Evaluación

```bash
tamnora eval harness/scripts/example-dataset.jsonl \
  --provider openai-compatible --model mock-agent \
  --trials 3 --concurrency 2 --judge-model mock-agent
```

### 15.5 API desde Node

```js
import {
  runAgent,
  resolveProviderRuntime,
  createTools,
  Store,
} from './harness/packages/core/src/index.js';

const store = new Store(':memory:');
const { provider, config } = resolveProviderRuntime({
  providerId: 'ollama',
  baseUrl: 'http://localhost:11434',
});
const tools = createTools({ root: process.cwd() });

const result = await runAgent({
  provider,
  config,
  model: 'llama3',
  messages: [{ role: 'user', content: 'hola' }],
  tools: tools.definitions,
  execute: tools.execute,
  onEvent: (e) => { if (e.type === 'text') process.stdout.write(e.delta); },
});
```

---

## 16. Apéndices

### 16.1 Códigos HTTP del server

`200`, `201`, `400`, `401` (login/lockout), `403` (CSRF/loopback),
`404`, `405`, `409` (carpeta existe), `413` (archivo grande), `415` (binario),
`429` (lockout), `500`, `502` (juez/compact).

### 16.2 Archivos de estado

| Archivo | Contenido |
|---|---|
| `runtime.json` | `{ pid, port, host, url, cwd, provider, model, tunnel, startedAt, children }` |
| `.tamnora.pid` | pid del server |
| `bridge.json` | `{ pid, url, provider, port, childPid, startedAt }` |
| `logs/server.log`, `logs/bridge.log` | logs con timestamp |

### 16.3 Eventos SSE (chat) — referencia

```
start → user → (text|reasoning)* → (tools|tool_call|tool_result|permission|permission_resolved)*
      → (stall|retry|trim|warning)* → done | aborted | error
```

### 16.4 Convenciones de código

- JavaScript puro (ESM, comillas simples), **sin TypeScript**.
- El runtime usa **solo módulos de Node** (agregar dependencias es una decisión
  de producto).
- Lógica de negocio fuera de las capas de UI.
- Instrucciones del agente en `AGENTS.md`; no agregar comentarios salvo que
  aporten contexto no obvio.

### 16.5 Enlaces

- [`README.md`](README.md) — inicio rápido.
- [`CHANGELOG.md`](CHANGELOG.md) — versiones.
- [`AGENTS.md`](AGENTS.md) — arquitectura y convenciones.
- [`SECURITY.md`](SECURITY.md) — modelo de amenaza.
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — contribución.
