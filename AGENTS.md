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
pnpm test           # tests (node:test), con el temporal de la corrida aislado
pnpm lint           # ESLint
```

El harness corre con **cwd = raiz del repo**: lee el `AGENTS.md` y el `tamnora.json`
de ahi, y guarda el estado en la base global de la casa de Tamnora. Los scripts de `pnpm tamnora` /
`pnpm serve` invocan los bins **por path**, no con `pnpm --filter`; cambiarlo moveria
el cwd y `loadInstructions` dejaria de encontrar las instrucciones **en silencio**
(no tira error si el archivo no existe).

Antes de dar por terminado un cambio, ejecutar `pnpm lint` y `pnpm test`.

`pnpm test` tarda ~6 min porque 26 archivos abren Chrome (la mitad del tiempo).
Para el loop de desarrollo se saltean con `TAMNORA_TEST_SIN_NAVEGADOR=1 pnpm test`
(~45 s); el gate vive en `test/helpers.js` (`HAY_NAVEGADOR` / `SIN_NAVEGADOR`), y
`pnpm test` a secas y la release los corren siempre. Cada test tiene un **tope de
120 s** (`--test-timeout` del runner): si un test de navegador se cuelga, la corrida
termina con exit 1 en vez de quedar trabada (`docs/operacion.md`).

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

## Mapa de la documentacion

Este archivo trae **lo que aplica en todos los turnos**. El detalle vive en `docs/`
y **no se inyecta en el prompt**: se lee con `read` cuando la tarea toca ese tema.
Ante la duda, leelo antes de tocar el codigo; ahi esta el porque de cada decision.

| Si vas a tocar… | Lee |
|---|---|
| el server, la casa, auth, guardas, CSP, runs, SSE, `/api/state`, permisos del broker, el agente autonomo o las tareas programadas | `docs/servidor.md` |
| cualquier ruta `/api/*` (agregar, cambiar o borrar una) | `docs/server-endpoints.md` |
| `server/public/**` o `public/styles.css`: modulos de la consola, palette, comandos `/` y `!`, explorador, markdown, artefactos, visor, temas, UX | `docs/consola-cliente.md` |
| una tool (agregar/cambiar), un formulario `ask_user`, botones, checklist o el navegador headless | `docs/herramientas.md` |
| MCP: transporte, entorno confinado, redaccion, catalogo, carga diferida, permisos | `docs/mcp.md` |
| TTS, la tool `speak`, el dictado del input o manos libres | `docs/voz.md` |
| canales de mensajeria: Telegram (permisos con botones, vinculos de sesion, proyecto por chat, avisos), correo (IMAP/SMTP, permisos con SI/NO) y WhatsApp (solo avisos, Cloud API) | `docs/canales.md` |
| dev servers declarados, puertos, `/static-server` o el preview por tailscale | `docs/procs-y-preview.md` |
| subagentes (`lib/tasks.js`, `core/src/agents/**`) | `docs/subagentes.md` |
| el agente coordinador y los trabajos en segundo plano (`task` en background, jobs, topes de agentes) | `docs/coordinador.md` |
| proveedores, modelos, capacidades, API keys o esfuerzo de razonamiento | `docs/proveedores.md` |
| skills, hooks, plugins o las tools de administracion (`install_*`) | `docs/extensiones.md` |
| el CLI (`run`, `repl`, flags) | `docs/cli.md` |
| persistencia, mantenimiento de la base, release o update | `docs/operacion.md` |
| el agente por objetivo (criterios, intentos, verificacion) | `docs/agente-por-objetivo.md` |
| Android/Termux (correr el harness en la tablet, instalar en un comando y limites de la plataforma) | `docs/android-termux.md` (y `harness/scripts/install-termux.sh`) |

Regla: si un cambio **agrega o borra** una ruta `/api/*`, tiene que quedar en
`docs/server-endpoints.md` — `test/docsSync.test.js` cruza las rutas del server
contra `AGENTS.md` + `docs/**/*.md` y falla ante cualquier deriva.

## Modos de agente

`core/src/agent/modes.js` define los modos (lista blanca `tools` + `systemPrompt`):

| Modo | Que permite |
|---|---|
| `agent` (Build) | todo el toolset; `mode.tools` es `null` (sin limite) |
| `autonomo` (Autónomo) | igual que `agent`, pero el turno corre **contra un objetivo verificable** (ver `docs/agente-por-objetivo.md`): si el pedido no trae criterio de aceptación, el prompt le pide al modelo que lo pregunte con `ask_user` |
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

## Tools y permisos

La tabla completa de tools (que hace cada una y con que permiso) esta en
`docs/herramientas.md`. Lo que hay que tener presente siempre:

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
- **Vecinos de solo lectura** (`read_outer`): `read`/`read_document`/`list`/`glob`/`grep`
  aceptan un path fuera del workspace si cae en la carpeta que lo **contiene** (los
  proyectos vecinos), y lo preguntan con el seudo-tool `read_outer` (default `ask`; se
  edita en Ajustes). `write`/`edit` siguen confinados al workspace.
- **Full autónomo** (`/full-autonomo si|no` → `POST /api/sessions/:id/autonomy`):
  esa sesión aprueba los permisos sola y `ask_user` se responde con
  `full autónomo: decidí vos` en vez de esperar a un humano. Vive en memoria.

## Memoria y reglas por path

- **Memoria durable** (`core/src/memory/index.js`): por **proyecto** en
  `<cwd>/.tamnora/memory/` (`MEMORY.md` índice acotado a 200 líneas / 25 KB + un
  `.md` por tema). La escribe el agente con la tool `memory`
  (`read`/`write`/`search`/`list`; `write` = `ask`) y `createPromptBuilder` inyecta
  un bloque `## Memoria del proyecto` (head del índice) por workspace. Se edita en la
  pestaña **config → memoria** del panel derecho (es del proyecto, no del harness) o
  con `GET/PUT/DELETE /api/memory` (y `PUT /api/memory` para el índice). Config
  `memory.enabled` (default on).
- **Esquema de la base** (`core/src/dbschema/index.js`): por **proyecto** en
  `<cwd>/.tamnora/db-schema/` (`schema.json` fuente de verdad + `schema.md` índice
  derivado). Lo escribe el agente con la tool `db_schema` (`read`/`table`/
  `remove_table`/`column`/`drop_column`/`relation`/`import_sql`; `read` = `allow`,
  el resto `ask`). `import_sql` vuelca un dump `CREATE TABLE` (texto o un `.sql`
  del workspace) y resuelve las FK por nombre. `createPromptBuilder` inyecta un
  bloque `## Esquema de la base` acotado (40 tablas, 8 columnas por tabla) por
  workspace, solo si hay esquema. El JSON usa el
  formato del diseñador visual (`tables[].{id,name,x,y,columns}`, `fk` en la
  columna) para que se pueda abrir ahí. La pestaña **schema** del panel derecho
  (al lado de *git*) resume el esquema del proyecto y el **canvas**
  (`#dbschema-canvas`) se abre en grande en `#dbschema-modal` (botón *ampliar* y la
  tarjeta que la tool deja en el chat): las tarjetas se arrastran y la
  posición se guarda con `PUT /api/db-schema/layout` (`positions`), que además
  acepta `{ auto: true }` para **auto-ordenar**: una columna por nivel de
  dependencia de las FK, sin superponer (`moveTable` / `autoLayoutSchema` en el
  core, puros y testeados). Los nodos del canvas se mudan
  al modal, no hay dos canvas. El comando
  `/db-structura` de la consola manda un prompt fijo para que el agente lo arme o
  lo actualice (`DB_STRUCTURE_PROMPT` en `public/chat.js`). Config
  `dbSchema.enabled` (default on).
- **Reglas por path** (`core/src/rules/index.js`): archivos `.md` (config `rules`,
  default `['.tamnora/rules/*.md']`) con frontmatter `paths:` (globs). Las que no
  tienen `paths` son estáticas y van al system prompt (como las instrucciones). Las
  contextuales se **inyectan en runtime** por el seam (`tool.after`) cuando una tool
  toca un archivo que matchea (`server/src/lib/rules.js`, dedup por run): son
  efímeras, entran al contexto de las rondas siguientes pero **no** se persisten
  (`runAgent.transient`).

## Perfil del usuario

Datos que el agente conoce de la persona, guardados como JSON en `app.json` ->
`profile` (`{ address, assistant, name, language, notes, fields }`; `lib/profile.js`). `address`
es como hay que dirigirse ("Señor", "Amo", "Daniel"…); `assistant` es como el
usuario llama al agente (va en el bloque `## Cómo te llaman`, arriba del de usuario);
`fields` son pares libres para
lo que se agregue. Se editan en la pestaña **Perfil** de la consola o con
`GET/PUT /api/profile`, y `createPromptBuilder` los inyecta como bloque
`## Sobre el usuario` en el system prompt de **todas** las corridas del server
(consola, Telegram, subagentes), sin recargar nada.

## Convenciones de codigo

- JavaScript/JSX puro (sin TypeScript), ESM, comillas simples.
- **Dependencias**: el runtime usa **solo modulos de Node**. Agregar una dependencia es
  una decision de producto: justificarla y evitar hacerlo salvo que aporte un salto claro.
- No agregar comentarios salvo que aporten contexto no obvio.
- Mantener la logica de negocio fuera de las capas de UI.
- **La doc se mantiene al dia**: lo que aplica a todos los turnos va en este
  archivo y el detalle en `docs/`. Toda ruta nueva de `/api/*` se agrega a la tabla
  de `docs/server-endpoints.md` (y una ruta que se borra se saca de ahi).
  `test/docsSync.test.js` cruza las rutas registradas en el server con las que
  mencionan `AGENTS.md` y `docs/`, y falla ante cualquier deriva.

## Entorno

- **Node >= 22.13** (`package.json` → `engines.node`; lo verifica `tamnora doctor`).
- Variables de entorno del harness se acceden con `envValue`/`getEnv` (`core/src/env.js`).
- Las API keys nunca se hardcodean ni se commitean; van en `.tamnora/` o via `env:VAR`.

## Git

- Mensajes de commit en espanol, con prefijos tipo `feat:`/`fix:`.
- No commitear, hacer push ni abrir PRs salvo que se pida explicitamente.
- Nunca commitear `.tamnora/`, `tamnora.json`, `.env*`, `.npmrc`, `*.db`.
