# MCP

> Movido de `AGENTS.md`. Transportes, entorno confinado, redaccion, catalogo y busqueda, carga diferida y permisos.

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
  el panel derecho → **config → mcp** o con `install_mcp` (`npx -y @playwright/mcp@latest`).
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
  Se edita en el panel derecho → **config → mcp** (modo + fijas + conteo) o con `PUT /api/settings`;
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
