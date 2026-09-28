# AGENTS.md

## Descripción del proyecto

**Tamnora Chat** es una aplicación web de chat (SPA) 100% frontend que se integra con **OpenRouter** para acceder a modelos de IA gratuitos. No tiene backend propio ni procesos locales.

- **Frontend**: React 19 + Vite 8
- **Estilos**: Tailwind CSS 3
- **Estado**: React Hooks (sin Redux/Zustand)
- **Markdown**: react-markdown + rehype-highlight
- **PWA**: vite-plugin-pwa

Para una explicación completa de la arquitectura (streaming, tool calling, skills, visión, voz), ver `INTEGRACION_IA.md`.

## Comandos

Usar **pnpm** (hay `pnpm-lock.yaml`; no usar npm ni yarn).

```bash
pnpm dev       # servidor de desarrollo con HMR
pnpm build     # build de producción
pnpm lint      # ESLint
pnpm preview   # previsualizar el build
pnpm test      # tests de core y server (node:test)
pnpm tamnora <cmd>  # CLI/TUI del harness (run | eval | mcp | serve | init | REPL · sin args = TUI)
pnpm serve     # consola web del harness (chat + evaluación + proveedores) en localhost
pnpm harness <tarea.json>  # agente headless legacy, ver scripts/harness.mjs
pnpm mock       # proveedor local de prueba (OpenAI-compatible + Ollama)
```

No hay framework de tests para la SPA. Antes de dar por terminado un cambio, ejecutar `pnpm lint`, `pnpm test` y `pnpm build`.

## Estructura

```
src/
  components/    # Componentes de UI (Header, ChatInput, ChatMessages, ...)
    ui/          # Primitivas reutilizables (button, select, textarea)
  hooks/         # Hooks de React (useChat, useModels, useSettings, useTheme, useMcp)
  lib/           # Lógica no-React (models, skills, tools, utils)
    providers/   # Adaptadores de IA (openrouter, openaiCompatible, ollama) + parsers
    agent.js     # Loop de agente puro (sin React), reutilizable headless
    mcp.js       # Cliente MCP remoto (Streamable HTTP)
    localFiles.js # Acceso de solo lectura a una carpeta local (File System Access API)
    harness.js   # Runner de tareas para evaluación headless
  App.jsx        # Orquestador principal
  main.jsx       # Punto de entrada
scripts/
  harness.mjs    # CLI headless legacy: `pnpm harness <tarea.json>`
packages/
  core/          # @tamnora/core — engine Node: agent, providers, tools, mcp, config, storage (SQLite), eval
  cli/           # @tamnora/cli — bin `tamnora` (run | eval | mcp | serve | init | REPL)
  server/        # @tamnora/server — HTTP + SSE sin dependencias + consola web (public/)
```

- Alias de importación: `@/*` → `./src/*` (`vite.config.js`, `jsconfig.json`). Usar `@/...` en lugar de rutas relativas largas.
- Para poder importar `lib/` desde Node (harness), los imports relativos dentro de `lib/` llevan extensión `.js`.

## Harness local (CLI-first)

El objetivo del proyecto es un **harness local para IAs** (estilo opencode). El engine vive en `packages/core` (Node puro, sin React) y el CLI en `packages/cli`.

```bash
pnpm tamnora                      # consola TUI full-screen (REPL si no hay TTY)
pnpm tamnora repl                 # REPL de línea
pnpm tamnora run "hola" --provider openrouter --model <id>
pnpm tamnora eval <dataset.jsonl> --model <id> [--trials N]
pnpm tamnora init                 # crea tamnora.json
```

- Config en `tamnora.json` (ver `tamnora.example.json`) + instrucciones desde `AGENTS.md`.
- Estado en `.tamnora/tamnora.db` (SQLite vía `node:sqlite`, sin dependencias nativas).
- Fase 0 usa **cero dependencias** (parser `node:util.parseArgs`, tests `node:test`, colores ANSI propios). El harness completo (tools, MCP stdio, evaluación, server, TUI) mantiene esa regla: solo módulos de Node.

### Consola TUI

`packages/cli/src/tui/` implementa una consola full-screen (estilo opencode/codex) **sin dependencias**: alt-screen (`\x1b[?1049h`), modo raw, render incremental y parser de teclas propio.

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

Tools confinadas al **workspace** (`packages/core/src/tools/`), con guarda de rutas (`resolveInRoot`) y permisos:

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

`packages/server` es un HTTP **sin dependencias** (`node:http`) que reusa el engine del core. `createTamnoraServer({ cwd, ... })` no escucha hasta llamar `listen()` (útil en tests con `port: 0`).

```bash
pnpm serve                     # consola en http://127.0.0.1:4317 (bin tamnora-server)
pnpm tamnora serve --port 8080 --dir ./proyecto --yes
```

| Endpoint | Qué hace |
|---|---|
| `GET  /api/health` / `GET /api/providers` / `GET /api/models?provider=` | estado, proveedores y modelos |
| `PUT  /api/providers/:id`, `DELETE /api/providers/:id`, `POST /api/providers/:id/test` | alta/baja/edición y prueba de proveedores |
| `GET/PUT /api/settings` | provider/model activos |
| `GET/POST /api/sessions`, `GET/DELETE /api/sessions/:id` | sesiones + mensajes |
| `POST /api/chat` | **SSE**: eventos `start`, `text`, `reasoning`, `tool_call`, `tool_result`, `done`, `error` |
| `GET  /api/mcp?connect=1` | servidores MCP configurados (y sus tools) |
| `POST /api/eval` | **SSE**: eventos `run`, `result`, `summary` (matriz + scorers) |
| `GET  /api/runs`, `GET /api/runs/:id` | historial de evaluaciones |
| `GET  /` | consola web (vanilla JS, sin build) desde `packages/server/public/` |

- El chat usa `POST` + `fetch` con `ReadableStream` (no `EventSource`, que es solo GET). El cliente parsea frames `event:`/`data:`.
- Host/puerto salen de `config.server` (`tamnora.json`) y se pueden forzar con `--host`/`--port`.
- `--static <dir>` sirve un build propio en `/`; por defecto sirve la consola incorporada.
- En el server, las tools con permiso `ask` se resuelven con `yes` (`--yes`); sin eso quedan denegadas.
- La SPA React (`src/`, `pnpm dev`) sigue siendo independiente; la consola del server es otra UI sobre el mismo engine.

## Proveedores de IA

La app no depende de un único proveedor. La capa `lib/providers/` expone adaptadores con interfaz común `listModels()` / `streamChat()`:

- `openrouter`: modelos gratuitos, clave por defecto desde `.env`.
- `openai-compatible`: cualquier API compatible con OpenAI (base URL + key).
- Presets sobre el adaptador OpenAI-compatible: **DeepSeek**, OpenAI, Groq, Mistral, xAI, Together, Fireworks, Cerebras y Perplexity (`lib/providers/presets.js`). Agregar uno es una línea.
- `ollama`: modelos locales vía `/api/chat` (NDJSON, sin clave).
- **Proveedores personalizados**: creados desde la UI con URL + lista de modelos manual (para gateways sin `/models`); viven en `customProviders` y reutilizan el adaptador OpenAI-compatible.
- **Modelos manuales por proveedor**: cualquier proveedor puede declarar su lista en `providerModels[<id>]`, que tiene prioridad sobre `/models`. La pestaña Proveedor incluye "Probar conexión" (`testProviderConnection`).

El proveedor activo se elige en ⚙ Configuración → Proveedor. La API key, la base URL y los modelos manuales se guardan **por proveedor** en `tamnora-settings-v2`.

## MCP

El protocolo MCP (JSON-RPC 2.0) tiene **dos clientes** según el entorno:

- **SPA**: `src/lib/mcp.js`, solo **Streamable HTTP**. Los servidores stdio no funcionan en el navegador (requieren un proxy local). Se configuran en ⚙ Configuración → Tools.
- **Core/CLI** (`packages/core/src/mcp/`): HTTP **y stdio**. `connectMcpServer` elige el transporte (`mcpTransport`): `{ "url": ... }` → HTTP; `{ "command": ..., "args": [...] }` (o `"type": "stdio"`) → proceso hijo.

```jsonc
// tamnora.json → mcp[]
{ "id": "echo", "name": "Echo", "type": "stdio", "command": "node", "args": ["scripts/mcp-echo-server.mjs"], "enabled": true }
```

- Las tools se exponen al modelo como `mcp__<servidor>__<tool>` (sanitizado, máx. 64 chars) y se combinan con las locales en `createTools({ mcp })`.
- `tamnora mcp [--dir] [--json]` conecta y lista servidores + herramientas (código 1 si alguno falla).
- En Windows, comandos "pelados" (`npx`, `uvx`) se lanzan con shell; rutas absolutas sin shell (`server.shell` lo fuerza).
- Demo sin red: `scripts/mcp-echo-server.mjs` (tools `echo` y `add`) y proveedor `pnpm mock`.

## Harness headless

`lib/agent.js` contiene el loop de tool calling sin React ni APIs de navegador, así que `scripts/harness.mjs` puede ejecutarlo en Node con un JSON de tarea (ver `scripts/example-task.json`). Soportado por `lib/harness.js` (`runTask`).

## Convenciones de código

- JavaScript/JSX puro (sin TypeScript).
- Componentes como funciones, con hooks. Un componente por archivo, `PascalCase` (p. ej. `MessageBubble.jsx`); hooks con prefijo `use`, `camelCase`.
- Comillas simples.
- Tailwind para estilos. Combinar clases con `cn()` de `src/lib/utils.js` (clsx + tailwind-merge).
- No agregar comentarios salvo que aporten contexto no obvio.
- Mantener la lógica de negocio fuera de los componentes: hooks en `hooks/`, utilidades en `lib/`.

## Entorno

Variables en `.env` (ignorado por git, **nunca commitearlo**):

```bash
VITE_OPENROUTER_API_KEY=sk-or-v1-xxxxxxxxxxxxx
VITE_SITE_URL=https://tamnora.com
VITE_SITE_NAME=Tamnora Chat
```

Se accede con `import.meta.env.VITE_*`. No hardcodear claves.

## Estado y persistencia

La configuración se guarda en `localStorage` con claves con prefijo `tamnora-*` (p. ej. `tamnora-settings-v2`, `tamnora-preferred-model`, `tamnora-geo`). Mantener ese esquema y no introducir librerías de estado global.

## Git

- Mensajes de commit en español, con prefijos tipo `feat:`/`fix:` (ver historial).
- No commitear, hacer push ni abrir PRs salvo que se pida explícitamente.
