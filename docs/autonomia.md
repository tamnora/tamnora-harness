# Autonomia: que el agente consiga sus propias herramientas

Documento de diseno e implementacion de la capacidad de **autonomia**: el agente
puede buscar, instalar y **crear** herramientas (MCPs, skills, plugins,
subagentes y hooks) sin que el usuario las monte a mano.

> Estado: implementado. Ver la seccion **Autonomia** de `AGENTS.md` para el
> detalle de los contratos (tools, rutas, permisos) y
> `harness/packages/server/test/capabilities.test.js` para la cobertura.

## El problema

El harness **ya tenia** las tools de administracion (`install_mcp`,
`install_skill`, `search_mcp`, `search_skills`), pero en la practica el agente
casi nunca las usaba. Tres motivos, en orden de impacto:

1. **El modelo no sabia que existian.** El system prompt listaba a mano once
   tools ("Tus herramientas locales son read, list, glob, grep, write, edit,
   bash, fetch_url y git_*"), asi que el modelo leia esa lista como el
   toolset **cerrado**. La lista estaba ademas desactualizada: de las 21 tools
   locales no nombraba `screenshot`, `console_errors`, `preview_url`,
   `ask_user`, `offer_choices`, `show_plan`, `show_chart`, `generate_image` ni
   `speak`. Y de las tools de administracion no decia nada.
2. **"Instalado" no significaba "instalado y funcionando".** `install_mcp`
   guardaba el servidor y devolvia `MCP "x" registrado`, aunque el proceso no
   arrancara: el error aparecia en el turno siguiente, como error de tool.
3. **Faltaban las salidas mas Powered.** Para una tool que no existe en ningun
   registro no habia camino: ni plugin, ni subagente, ni hook. Y lo que habia
   (plugins y hooks) exigia **reiniciar el server** para que apareciera.

Ademas, el **CLI y el server no se parecian**: el CLI armaba el registro MCP
solo con `tamnora.json` (no con los servidores guardados en la base, que es
global) y no cargaba skills. Un MCP instalado desde la consola era invisible
para `tamnora run`.

## La solucion

### 1. Anunciar la capacidad (`core/src/agent/capabilities.js`)

`buildCapabilitiesBlock({ mode, plugins })` arma un bloque de system prompt
que le dice al modelo **que puede conseguir si le falta una tool**, con el
criterio de cuando conviene cada salida:

| Salida | Cuando | Tool |
|---|---|---|
| MCP del registro oficial | primero: casi todo esta ahi | `search_mcp` → `install_mcp` |
| MCP propio | el registro no tiene lo que hace falta | `write` + `install_mcp` |
| Plugin | tool nativa del harness, sin proceso extra | `install_plugin` |
| Skill | instrucciones y convenciones, no codigo | `install_skill` |
| Subagente | delegar una tarea acotada | `install_agent` |
| Hook | observar el ciclo de vida | `install_hook` |

Es **por modo**: en Plan/Voz solo se promete lo que esta expuesto (las tools de
administracion de escritura no lo estan). Los **subagentes no lo reciben**: no
tienen esas tools, asi que prometerlas seria falso.

La lista de tools locales del preamble paso a salir de `TOOL_NAMES` (core), con
lo que ya no puede quedar desactualizada.

### 2. Verificar lo que se instala

`install_mcp` ahora **conecta** el servidor despues de guardarlo y devuelve
cuantas tools quedaron o el error real del arranque. Las rutas locales de
`command`/`args` se **absolutizan** contra la carpeta de la sesion: si no, el
MCP stdio las resolvía contra el cwd del proceso del server (que puede ser
otro proyecto).

### 3. Alcance: global o proyecto

La base es global, asi que un MCP instalado desde un proyecto contaminaba
todos. Cada servidor guardado ahora lleva `scope` (`global` | `project`) y
`cwd` (columnas nuevas en `mcp_servers`, con `ALTER TABLE` en `migrate()`).

- `global` (default): se conecta en todas las sesiones. El registro se arma
  **una vez** y se comparte.
- `project`: solo se conecta en sesiones de esa carpeta. Hay un registro por
  carpeta.

El merge vive en el core (`core/src/mcp/merge.js`: `mergeMcpServers`) y lo
usan **el server y el CLI**, para que los dos vean exactamente lo mismo.

Lo mismo aplica a skills y subagentes: `install_skill`/`install_agent` aceptan
`scope: "project"` y escriben en `<cwd>/.tamnora/…`.

### 4. Crear la tool que no existe

`install_plugin` e `install_hook` escriben el `.mjs` en el proyecto, **habilitan
los patrones** de ese proyecto (guardados en la base: `projectPluginPatterns` /
`projectHookPatterns`) y **recargan** el registro. La tool queda disponible en
el turno siguiente, sin reiniciar el server.

El opt-in se mantiene: sin patron declarado no se importa ningun modulo, asi
que abrir un repo de terceros sigue siendo seguro. Lo que cambia es que el
opt-in ya no exige editar `tamnora.json` (ni reiniciar).

Los registros de plugins y hooks pasaron a ser **por carpeta** (los patrones son
relativos al cwd) y **recargables**:
`POST /api/plugins/reload`, `POST /api/hooks/reload`.

### 5. Permisos que el usuario puede ajustar

`permissions` era solo de `tamnora.json`: no habia forma de preaprobar
`install_mcp` sin editar el archivo a mano. Ahora vive tambien en la base
(setting `permissions`) y **pisa** lo del archivo
(`ctx.effectivePermissions()`); se edita en Ajustes → Agente → *permisos por
herramienta* o con `PUT /api/settings { permissions }`.

`evaluatePermission` (`core/src/tools/permissions.js`) ademas acepta **comodines
en el nombre de la tool** (no solo en los argumentos de `bash`):

```jsonc
{ "permissions": { "install_skill": "allow", "mcp__*": "ask", "plugin__*": "deny" } }
```

### 6. Paridad CLI ↔ Server

El CLI (`run`, `repl`, `tui`) ahora:

- ve los MCP guardados en la base (ademas de `tamnora.json`);
- carga las **skills** (indice en el prompt + tool `skill`);
- tiene las **tools de administracion** (`cli/src/lib/adminTools.js`);
- puede **recargar** el registro MCP en caliente (`cli/src/lib/toolset.js`).

### 7. No-progreso con salida

Cuando el modelo se queda sin llamadas nuevas, antes de cortar se le da **una
ronda extra** con una pista (`NO_PROGRESS_HINT`): si te falta una capacidad,
pedila o instalala; si no, respondé. El corte definitive sigue existiendo
(`stopReason: "no_progress"`), pero el modelo tiene una oportunidad mas de
encontrar una salida.

## Bugs que aparecieron durante la implementacion

- **`reloadMcp` no desenrollaba el registro**: la promesa guardaba
  `{ registry, meta }` y el cierre llamaba `close()` sobre ese objeto, no sobre
  el registry. El proceso MCP quedaba vivo y el server no terminaba de bajar.
- **El cierre del server cerraba la base con runs vivos** (`database is not
  open`): `cancelAll()` vaciaba el mapa de runs, asi que no habia forma de
  esperar a que terminaran. Ahora `cancelAll()` **devuelve las promesas** de los
  runs y `close()` las espera (con tope de 3 s) antes de cerrar la base. Este
  bug era **preexistente**: se reprodujo con los cambios de este trabajo
  guardados en un stash.
- **Skills y subagentes se leian del cwd del server**, no del de la sesion: una
  skill creada en un proyecto no se veía en las corridas de ese proyecto. Ahora
  `skillsBlock(ctx, cwd)` / `agentsIndexPrompt(ctx, cwd)` reciben la carpeta y
  las rutas aceptan `?cwd=`.

## Tests

`harness/packages/server/test/capabilities.test.js` (11 casos):

- el prompt de agente anuncia las capacidades; en Plan no promete lo que no hay;
- `install_mcp` reporta el error de arranque y, con un servidor real, las tools
  que quedaron;
- `install_skill` con `scope: project` escribe en la carpeta de la sesion;
- `install_plugin` crea el plugin y su tool queda cargada;
- `install_hook` habilita los hooks del proyecto y los recarga;
- `install_agent` registra el subagente y queda delegable;
- un MCP de alcance `project` no aplica a otro proyecto;
- la politica de permisos se guarda y se filtra por proyecto;
- los hooks se recargan sin reiniciar el server.
