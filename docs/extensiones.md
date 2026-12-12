# Skills, hooks, plugins y autonomia

> Movido de `AGENTS.md`. Como se consiguen herramientas nuevas: skills, hooks, plugins y las tools de administracion.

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

## Hooks y plugins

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
