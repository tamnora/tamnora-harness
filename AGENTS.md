# AGENTS.md

## Descripción del proyecto

Este repo contiene **dos proyectos independientes** que comparten tooling, pero no código:

| Carpeta | Qué es |
|---|---|
| `chat/` | **Tamnora Chat**: SPA 100% frontend. Sin backend ni procesos locales. |
| `harness/` | **Tamnora harness**: agent local CLI-first (estilo opencode) en Node puro. |

- **chat/**: React 19 + Vite 8, Tailwind CSS 3, estado con React Hooks (sin Redux/Zustand), react-markdown + rehype-highlight, vite-plugin-pwa.
- **harness/**: `packages/core` + `packages/cli` + `packages/server`, **cero dependencias** (solo módulos de Node).

**No hay imports entre `chat/` y `harness/`**: son dos implementaciones paralelas del loop de agente y de los adaptadores de proveedores. Ver "Dos proyectos, una repo" al final.

La arquitectura del chat (streaming, tool calling, skills, visión, voz) está en `chat/INTEGRACION_IA.md`. La del harness, en este archivo.

## Comandos

Usar **pnpm** (hay `pnpm-lock.yaml`; no usar npm ni yarn). Todo se corre **desde la raíz**: los scripts de `package.json` delegan al workspace (`pnpm-workspace.yaml`).

```bash
pnpm dev       # servidor de desarrollo de la SPA (vite, corre en chat/) con HMR
pnpm build     # build de producción de la SPA → chat/dist/
pnpm preview   # previsualizar el build
pnpm lint      # ESLint (cubre chat/ y harness/ desde la raíz)
pnpm test      # tests del harness (node:test) — la SPA no tiene tests
pnpm tamnora <cmd>  # CLI/TUI del harness (run | eval | mcp | serve | init | REPL · sin args = TUI)
pnpm serve     # consola web del harness (chat + evaluación + proveedores) en localhost
pnpm mock      # proveedor local de prueba (OpenAI-compatible + Ollama)
```

El harness corre con **cwd = raíz del repo**: por eso lee el `AGENTS.md` y el `tamnora.json` de acá, y guarda el estado en `.tamnora/tamnora.db`. Los scripts de `pnpm tamnora` / `pnpm serve` invocan los bins **por path**, no con `pnpm --filter`; cambiarlo movería el cwd y `loadInstructions` dejaría de encontrar las instrucciones **en silencio** (no tira error si el archivo no existe).

Antes de dar por terminado un cambio, ejecutar `pnpm lint`, `pnpm test` y `pnpm build`.

## Estructura

```
chat/                    # Tamnora Chat (SPA)
  src/
    components/    # Componentes de UI (Header, ChatInput, ChatMessages, ...)
      ui/          # Primitivas reutilizables (button, select, textarea, modal)
    hooks/         # Hooks de React (useChat, useModels, useSettings, useTheme, useMcp)
    lib/           # Lógica no-React (models, skills, tools, utils)
      providers/   # Adaptadores de IA (openrouter, openaiCompatible, ollama) + parsers
      agent.js     # Loop de agente puro (sin React) que usa la SPA
      mcp.js       # Cliente MCP remoto (Streamable HTTP)
      localFiles.js # Acceso de solo lectura a una carpeta local (File System Access API)
    App.jsx        # Orquestador principal
    main.jsx       # Punto de entrada
  public/           # favicon, íconos PWA y svg
  index.html
  vite.config.js  tailwind.config.js  postcss.config.js  jsconfig.json  package.json
  INTEGRACION_IA.md # arquitectura de la SPA: streaming, tools, skills, visión, voz
harness/                # Tamnora harness (Node puro, cero dependencias)
  packages/
    core/          # @tamnora/core — engine Node: agent, providers, tools, mcp, config, storage (SQLite), eval
    cli/           # @tamnora/cli — bin `tamnora` (run | eval | mcp | serve | init | REPL)
    server/        # @tamnora/server — HTTP + SSE sin dependencias + consola web (public/)
  scripts/
    mock-provider.mjs     # proveedor local de prueba (OpenAI-compatible + Ollama)
    mcp-echo-server.mjs   # servidor MCP stdio de demo (tools `echo` y `add`)
    example-dataset.jsonl # dataset de ejemplo para `pnpm tamnora eval`
  tamnora.example.json    # plantilla de tamnora.json
pnpm-workspace.yaml  # workspace de pnpm: chat + harness/packages/*
eslint.config.js     # ESLint, 3 bloques: chat/src, consola del server, y node (harness)
```

- Workspace de pnpm: `chat` y `harness/packages/*`. Un solo `pnpm install` en la raíz. Los devDeps de ESLint viven en el `package.json` raíz porque `eslint.config.js` cubre los dos proyectos; el harness no instala nada.
- Alias de importación de la SPA: `@/*` → `./src/*`, relativo a `chat/` (`chat/vite.config.js`, `chat/jsconfig.json`).
- Los tres paquetes del harness se mantienen **siblings a la misma profundidad**: `cli` y `server` alcanzan a `core` por rutas relativas (`../../../core/src/index.js`). No moverlos a distinta profundidad sin cambiar esos shims.
- Las rutas en `tamnora.json` y en el `command`/`args` de los servidores MCP son **relativas al cwd** (la raíz), no a `harness/`.

## Harness local (CLI-first)

El objetivo del harness es ser un **harness local para IAs** (estilo opencode). El engine vive en `harness/packages/core` (Node puro, sin React) y el CLI en `harness/packages/cli`.

```bash
pnpm tamnora                      # consola TUI full-screen (REPL si no hay TTY)
pnpm tamnora repl                 # REPL de línea
pnpm tamnora run "hola" --provider openrouter --model <id>
pnpm tamnora eval <dataset.jsonl> --model <id> [--trials N]
pnpm tamnora init                 # crea tamnora.json
```

- Config en `tamnora.json` (ver `harness/tamnora.example.json`) + instrucciones desde `AGENTS.md`.
- Estado en `.tamnora/tamnora.db` (SQLite vía `node:sqlite`, sin dependencias nativas).
- Fase 0 usa **cero dependencias** (parser `node:util.parseArgs`, tests `node:test`, colores ANSI propios). El harness completo (tools, MCP stdio, evaluación, server, TUI) mantiene esa regla: solo módulos de Node.

### Consola TUI

`harness/packages/cli/src/tui/` implementa una consola full-screen (estilo opencode/codex) **sin dependencias**: alt-screen (`\x1b[?1049h`), modo raw, render incremental y parser de teclas propio.

- `layout.js` — renderer **puro** (`render(state, {cols, rows})` → `{ frame, cursor }`), testeable.
- `keys.js` — `parseKeys(input)` → acciones (`char`, `enter`, `backspace`, `up/down`, `interrupt`, `clear`).
- `app.js` — loop: raw mode, resize, streaming del agente, aprobación interactiva de permisos `ask` (`y/N`).
- Atajos: `enter` enviar · `↑/↓` historial · `ctrl+l` limpiar · `ctrl+c` cancelar/salir · `/salir` `/limpiar`.
- `tamnora` sin argumentos lanza la TUI sólo si hay TTY; si no, cae al REPL.

### Proveedores y ajustes

Los proveedores y la selección activa viven en **SQLite** (tablas `providers` y `settings`), fuera de `tamnora.json` (secretos en `.tamnora/`, gitignored).

- `composeProviderSettings({ providerId, stored, config, customProviders })` (en `config/providers.js`) mezcla el registro guardado sobre `tamnora.json`; lo consumen `resolveProviderRuntime` y `listProviderModels`.
- El CLI (`run`/`repl`/`eval`/`tui`) y el server resuelven con `resolveCliProvider` / `ctx.providerSettings`: **provider y modelo activos** salen de `settings`, con fallback a `config.provider`/`config.model`.
- Provinción de API keys: se guardan por proveedor (`apiKey: "env:VAR"` soportado) y se devuelven **enmascaradas** al cliente (`apiKeyHint`).
- Alta/baja/modificación desde la consola web → pestaña **proveedores** (o `PUT /api/providers/:id`, `DELETE`, `POST /api/providers/:id/test`). La selección activa se cambia con los selectores del topbar (`PUT /api/settings`).

### Tools locales (Fase 1)

Tools confinadas al **workspace** (`harness/packages/core/src/tools/`), con guarda de rutas (`resolveInRoot`) y permisos:

| Tool | Qué hace |
|---|---|
| `read` / `list` / `glob` / `grep` | explorar y leer el workspace |
| `write` / `edit` | crear/sobrescribir y reemplazo exacto (`replaceAll` opcional) |
| `bash` | comando en el root del workspace (timeout, cap de output) |

- Permisos en `tamnora.json` → `permissions`: `allow` \| `ask` \| `deny` (por tool o mapa de patrones para `bash`). Default: lectura `allow`, escritura/bash `ask`.
- En headless, `ask` se **deniega** salvo `--yes`. En el REPL, `ask` pregunta por consola.
- `--tools read,list,grep` limita las tools; `--no-tools` las desactiva.

### Evaluación (harness)

`pnpm tamnora eval <dataset.jsonl>` corre una matriz tareas × modelos × trials, cada tarea en un **workspace aislado** (con `fixture` opcional), y evalúa con **scorers**:

| Scorer | Qué verifica |
|---|---|
| `exact` / `contains` / `regex` | texto de la respuesta |
| `jsonSchema` | la respuesta es JSON válido contra un schema (validador mínimo, sin deps) |
| `toolCalled` | el modelo invocó una tool (y opcionalmente args) |
| `fileExists` / `fileContains` | estado del workspace |
| `script` | un comando (p. ej. tests) termina con el exit esperado |
| `llmJudge` | un modelo juez evalúa un criterio (`--judge-model`) |

- `expect` acepta string, objeto o lista: `{ "expect": [{ "toolCalled": "write" }, { "fileContains": { "path": "x.txt", "value": "hi" } }] }`.
- Flags: `--trials`, `--concurrency`, `--judge-model`, `--tools`, `--yes`, `--json`.
- Resultados y resumen en `.tamnora/tamnora.db` (`runs`, `run_results`).

### Servidor y consola web (Fases 5-6)

`harness/packages/server` es un HTTP **sin dependencias** (`node:http`) que reusa el engine del core. `createTamnoraServer({ cwd, ... })` no escucha hasta llamar `listen()` (útil en tests con `port: 0`).

```bash
pnpm serve                     # consola en http://127.0.0.1:4317 (bin tamnora-server)
pnpm tamnora serve --port 8080 --dir ./proyecto --yes
```

| Endpoint | Qué hace |
|---|---|
| `GET  /api/health` / `GET /api/providers` / `GET /api/models?provider=` | estado, proveedores y modelos |
| `PUT  /api/providers/:id`, `DELETE /api/providers/:id`, `POST /api/providers/:id/test` | alta/baja/edición y prueba de proveedores |
| `GET/PUT /api/settings` | provider/model activos |
| `GET/POST /api/sessions`, `GET/DELETE /api/sessions/:id` | sesiones + mensajes (`POST` acepta `cwd`: carpeta de trabajo de la sesión) |
| `GET  /api/folders?path=` | navegador de carpetas del server (unidades/subdirs); **solo conexiones loopback** |
| `POST /api/chat` | **SSE**: eventos `start`, `text`, `reasoning`, `stall`, `tool_call`, `tool_result`, `done`, `warning`, `error` |
| `GET  /api/mcp?connect=1` | servidores MCP configurados (y sus tools) |
| `POST /api/eval` | **SSE**: eventos `run`, `result`, `summary` (matriz + scorers) |
| `GET  /api/runs`, `GET /api/runs/:id` | historial de evaluaciones |
| `GET  /` | consola web (vanilla JS, sin build) desde `harness/packages/server/public/` |

- El chat usa `POST` + `fetch` con `ReadableStream` (no `EventSource`, que es solo GET). El cliente parsea frames `event:`/`data:`.
- **Carpeta de trabajo por sesión**: cada sesión guarda su `cwd` y las tools del chat se confinan a ese root (`createTools({ root: session.cwd })`). El `cwd` del server (`--dir`) sigue siendo el default y donde vive `.tamnora/tamnora.db`. En la consola, "Nueva sesión" abre un navegador de carpetas (`GET /api/folders`); enviar un mensaje sin sesión activa también lo pide antes.
- El selector de proveedores del topbar muestra solo los **configurados** (con API key o que no requieren key); el activo no configurado se lista marcado como `(sin configurar)`.
- Watchdog de estancamiento (`stallWarnMs`, default 90 s, configurable en `tamnora.json` o `body`): si el modelo no emite nada en ese tiempo se publica **una vez** el evento `stall` (⚠). `0` lo desactiva.
- Parciales SSE con throttle de 300 ms (`createPartialThrottle` en `routes/chat.js`): los eventos `text`/`reasoning` mandan el `full` acumulado, con último-valor por ventana; los eventos de tools se flushean antes.
- Catálogo de modelos con caché "último bueno" (`lib/modelCache.js`, TTL 30 min): si la fuente falla o devuelve vacío se conserva la última lista (`cached`/`stale` en la respuesta). Los modelos traen `label`, `vision` y `context` (context window) cuando el proveedor los informa.
- Tokens: los parsers capturan `usage` (OpenAI `usage`, Ollama `*_eval_count`), `runAgent` agrega por ronda (`usage` con `last_*` para el pie de contexto) y lo persiste en `messages.tokens_in/out`; la consola muestra el medidor en `#sb-tokens` con color por % del contexto (verde <25 %, amarillo <50 %, naranja <75 %, rojo ≥75 %).
- Host/puerto salen de `config.server` (`tamnora.json`) y se pueden forzar con `--host`/`--port`.
- `--static <dir>` sirve un build propio en `/`; por defecto sirve la consola incorporada.
- En el server, las tools con permiso `ask` se resuelven con `yes` (`--yes`); sin eso quedan denegadas.
- La SPA React (`chat/`, `pnpm dev`) sigue siendo independiente; la consola del server es otra UI sobre el mismo engine.

## Proveedores de IA (chat)

La app no depende de un único proveedor. La capa `chat/src/lib/providers/` expone adaptadores con interfaz común `listModels()` / `streamChat()`:

- `openrouter`: modelos gratuitos, clave por defecto desde `.env`.
- `openai-compatible`: cualquier API compatible con OpenAI (base URL + key).
- Presets sobre el adaptador OpenAI-compatible: **DeepSeek**, OpenAI, Groq, Mistral, xAI, Together, Fireworks, Cerebras y Perplexity (`lib/providers/presets.js`). Agregar uno es una línea.
- `ollama`: modelos locales vía `/api/chat` (NDJSON, sin clave).
- **Proveedores personalizados**: creados desde la UI con URL + lista de modelos manual (para gateways sin `/models`); viven en `customProviders` y reutilizan el adaptador OpenAI-compatible.
- **Modelos manuales por proveedor**: cualquier proveedor puede declarar su lista en `providerModels[<id>]`, que tiene prioridad sobre `/models`. La pestaña Proveedor abre el formulario de cada proveedor en un modal e incluye "Probar conexión" (`testProviderConnection`).

El proveedor activo se elige en ⚙ Configuración → Proveedor, o haciendo click en un proveedor para configurarlo. La API key, la base URL y los modelos manuales se guardan **por proveedor** en `tamnora-settings-v2`.

## MCP

El protocolo MCP (JSON-RPC 2.0) tiene **dos clientes** según el entorno:

- **SPA**: `chat/src/lib/mcp.js`, solo **Streamable HTTP**. Los servidores stdio no funcionan en el navegador (requieren un proxy local). Se configuran en ⚙ Configuración → Tools.
- **Core/CLI** (`harness/packages/core/src/mcp/`): HTTP **y stdio**. `connectMcpServer` elige el transporte (`mcpTransport`): `{ "url": ... }` → HTTP; `{ "command": ..., "args": [...] }` (o `"type": "stdio"`) → proceso hijo.

```jsonc
// tamnora.json → mcp[]   (las rutas son relativas al cwd = raíz del repo)
{ "id": "echo", "name": "Echo", "type": "stdio", "command": "node", "args": ["harness/scripts/mcp-echo-server.mjs"], "enabled": true }
```

- Las tools se exponen al modelo como `mcp__<servidor>__<tool>` (sanitizado, máx. 64 chars) y se combinan con las locales en `createTools({ mcp })`.
- `tamnora mcp [--dir] [--json]` conecta y lista servidores + herramientas (código 1 si alguno falla).
- En Windows, comandos "pelados" (`npx`, `uvx`) se lanzan con shell; rutas absolutas sin shell (`server.shell` lo fuerza).
- Demo sin red: `harness/scripts/mcp-echo-server.mjs` (tools `echo` y `add`) y proveedor `pnpm mock`.

## Dos proyectos, una repo

`chat/` y `harness/` son **implementaciones paralelas** del mismo dominio, no dos capas de la misma app. No comparten código: cada uno tiene su propio loop de agente, sus propios adaptadores de proveedores y su cliente MCP. Eso es a propósito — la SPA corre en el navegador y el harness en Node.

| Concepto | `chat/` | `harness/` |
|---|---|---|
| Loop de agente | `src/lib/agent.js` (5 rondas) | `packages/core/src/agent/runAgent.js` (8 rondas + `usage` + watchdog de estancamiento) |
| Proveedores | `src/lib/providers/` (7 archivos) | `packages/core/src/providers/` (7 archivos) |
| MCP | `src/lib/mcp.js` (solo HTTP) | `packages/core/src/mcp/` (HTTP + stdio) |
| Tools | 10 tools web (`get_weather`, `read_webpage`, `list_local_files`, …) | 7 tools de filesystem (`read`, `write`, `edit`, `bash`, …) |
| Estado | `localStorage` (`tamnora-settings-v2`) | SQLite en `.tamnora/tamnora.db` |

Los dos árboles de providers son forks: `presets.js` y `openrouter.js` son idénticos byte a byte, y los otros han divergido (el del core maneja mejor los errores y expone `usage`/`context`). **Unificar la duplicación exigiría que uno dependiera del otro**, lo que reintroduce acoplamiento: decidirlo es una decisión de producto, no un refactor mecánico. Si se hace, el candidato natural es que el harness consuma su propio core y la SPA se quede como está (o al revés, extrayendo un `@tamnora/providers` compartido).

Mientras tanto: **no importes nada de un proyecto al otro**, y si tocás un comportamiento de agentes/proveedores, revisá si la contraparte necesita el mismo cambio.

## Convenciones de código

- JavaScript/JSX puro (sin TypeScript).
- Workspace de pnpm: cada carpeta tiene su `package.json`; los devDeps de ESLint están en la raíz porque la config cubre los dos proyectos.
- Componentes como funciones, con hooks. Un componente por archivo, `PascalCase` (p. ej. `MessageBubble.jsx`); hooks con prefijo `use`, `camelCase`.
- Comillas simples.
- Tailwind para estilos. Combinar clases con `cn()` de `chat/src/lib/utils.js` (clsx + tailwind-merge).
- No agregar comentarios salvo que aporten contexto no obvio.
- Mantener la lógica de negocio fuera de los componentes: hooks en `hooks/`, utilidades en `lib/`.
- Los modales usan el primitivo `chat/src/components/ui/modal.jsx` (`<dialog>` nativo, top layer: anida bien, cierra con Escape).

## Entorno

Variables en `chat/.env` (ignorado por git, **nunca commitearlo**):

```bash
VITE_OPENROUTER_API_KEY=sk-or-v1-xxxxxxxxxxxxx
VITE_SITE_URL=https://tamnora.com
VITE_SITE_NAME=Tamnora Chat
```

Se accede con `import.meta.env.VITE_*` (Vite lo resuelve desde la raíz del proyecto, que ahora es `chat/`). No hardcodear claves.

## Estado y persistencia

La configuración se guarda en `localStorage` con claves con prefijo `tamnora-*` (p. ej. `tamnora-settings-v2`, `tamnora-preferred-model`, `tamnora-geo`). Mantener ese esquema y no introducir librerías de estado global.

## Git

- Mensajes de commit en español, con prefijos tipo `feat:`/`fix:` (ver historial).
- No commitear, hacer push ni abrir PRs salvo que se pida explícitamente.
