# Tamnora Harness

Harness local para IAs: un agente **CLI-first** (estilo opencode) en Node puro,
con REPL de terminal, consola web, tools locales y MCP.

- **Sin dependencias**: solo modulos de Node (`node:sqlite`, `node:crypto`, ...).
- **Local**: corre en tu maquina y guarda el estado en tu casa local.
- **Multi-proveedor**: OpenRouter, OpenAI, Anthropic (Claude), Google Gemini,
  proveedores compatibles (DeepSeek, Groq, Mistral, xAI, Together, Fireworks,
  Cerebras, Perplexity) y Ollama.
- **Navegador headless**: tools `screenshot` y `console_errors` (renderiza JS y
  saca una captura PNG o lista los errores de consola) y `preview_url`.
- **Voz**: el agente narra su progreso, puede **leer la respuesta final** (sin
  bloques de codigo ni tablas) y mandar audio bajo pedido (`speak`,
  `/audioresumen`). La síntesis usa el **proveedor** cuando el modelo habla y el
  servicio Edge como respaldo. El **modo Voz** habilita **manos libres**: hablás
  y responde en audio, como una conversacion (y solo escribe notas
  `.md`/`.json`).
- **Actualizar desde la consola**: la consola avisa cuando hay una version nueva
  y la instala con un click (el server se reinicia solo).
- **Memoria y reglas**: memoria durable por proyecto (`memory`) y reglas por path
  que se inyectan solo cuando el agente toca el archivo.
- **Automatizacion**: tareas programadas (`every`, `daily`, cron) que corren solas
  y **deshacer** un turno (restaura los archivos a como estaban).
- **Contexto y costo**: skills on-demand, MCP con **carga diferida** (índice +
  router `mcp_call`), auto-compactacion, `max_tokens` por ronda y prompt caching.
- **UI interactiva**: el agente pide un **formulario** (`ask_user`), ofrece
  **botones** (`offer_choices`) o muestra un **checklist** (`show_plan`); la
  consola los renderiza.
- **Visualizaciones**: imágenes inline en el markdown (`![alt](url)`, solo de
  orígenes permitidos), gráficos de datos (`show_chart`: barras, líneas o torta
  como SVG) y generación de imágenes (`generate_image`) con el mismo modelo del
  chat cuando sabe generar; se ven en la consola y en Telegram llegan como foto.
- **Artefactos en el chat**: un bloque `svg` o `html` en la respuesta se
  **renderiza en el mensaje** (sin archivo ni servidor): el dibujo se ve y el
  código queda a mano. Cualquier bloque de código se abre en un **visor** con
  pestañas de código y vista previa, y el artefacto se puede ver **a pantalla
  completa**. Las URLs que escribe el agente (o vos) son
  **clickeables** y abren en una pestaña nueva.
- **Capacidades por modelo**: cada modelo declara qué sabe (visión, imagen,
  video, voz, escucha, tools, razonamiento) y las tools resuelven con el mismo
  modelo del chat cuando puede (imagen y voz).
- **Plataforma**: hooks y plugins locales declarados en `tamnora.json`
  (`.tamnora/hooks`, `.tamnora/plugins`; nunca se cargan por presencia).
- **Autonomía**: si al agente le falta una herramienta, **la consigue solo** —
  busca un MCP en el registro oficial, instala uno propio, crea un plugin, una
  skill o un subagente. Todo pasa por permiso (`ask`), con alcance global o por
  proyecto.

## Instalacion

```bash
npx @danieltmn/tamnora --help
# o global
npm i -g @danieltmn/tamnora
```

Requiere **Node.js >= 22.13** (por `node:sqlite`).

### Android (Termux)

El harness corre **en la tablet**, sin servidor en otra maquina: Termux trae Node
para Android y el server escucha en `127.0.0.1`. Instalar [Termux desde
F-Droid](https://f-droid.org/packages/com.termux/) (o los APK de sus releases de
GitHub; el de Play Store esta abandonado) y correr el instalador:

```bash
sh harness/scripts/install-termux.sh      # desde un clon del repo
# o, con el repo publicado:
curl -fsSL https://raw.githubusercontent.com/tamnora/tamnora-harness/main/harness/scripts/install-termux.sh | sh
tamnora server --init
```

El script instala `nodejs-lts`, `git` y `openssl`, verifica el piso de Node,
instala el paquete y corre `tamnora doctor`. Despues la consola se abre en el
Chrome de la tablet en `http://127.0.0.1:4517` (es origen seguro: se instala como
app, y el manifest toma el nombre de Ajustes -> **Apariencia**). `tamnora server
--web` abre el navegador con `termux-open-url`.

Limites de Android:

- **Sin acceso remoto**: `tamnora bridge` necesita el binario `tailscale serve`,
  que la app de Tailscale de Android no trae. Para entrar desde otra maquina,
  `tamnora server --host 0.0.0.0` y la IP del tailnet (HTTP plano, sin PWA).
- **Navegador headless**: `screenshot`/`console_errors` usan el `chromium` de
  Termux (`pkg install x11-repo chromium`); ahi se lanza con `--no-sandbox`.
- **Arranque automatico**: `tamnora autostart install` deja
  `~/.termux/boot/tamnora.sh` (`termux-wake-lock` + `server --stream`) y requiere
  el complemento **Termux:Boot**. El bridge no tiene entrada (no hay tailscale).
- La **casa** queda en `~/.config/tamnora` (Termux): es otra base, con sus
  claves. `tamnora config export` / `import` pasa proveedores y ajustes entre
  equipos.

Paso a paso completo (tablet nueva, Termux:Boot y demas): [`docs/android-termux.md`](docs/android-termux.md).

## Uso rapido

```bash
tamnora init                  # crea la configuracion (proveedor, modelo)
tamnora                       # REPL de linea en la terminal
tamnora run "hola"            # tarea headless
tamnora mcp [--json]          # servidores MCP: tools, recursos y prompts
tamnora serve                 # consola web
```

### REPL de terminal

```bash
tamnora                   # REPL de linea (prompt tamnora>)
tamnora repl              # idem, explicito
```

Conserva el historial entre mensajes, pregunta los permisos `ask` en la misma
linea (`[y/N]`) y entiende `/model`, `/provider`, `/system`, `/estricto`,
`/esfuerzo`, `/clear`, `/session` y `/exit`. `/estricto` (o `--strict`) prende el
modo **solo lo pedido**: el agente hace exactamente lo que pedis, sin refactors ni
cambios fuera del pedido.

Para trabajar con vistas, diffs y permisos con botones esta la **consola web**
(`tamnora server`), mas abajo.

### Server como servicio

```bash
tamnora server --init         # crea la casa y arranca (segundo plano)
tamnora server --start        # arranca (default)
tamnora server --web          # abre la consola en el navegador (opt-in)
tamnora server --reload       # reinicia aplicando config/codigo
tamnora server --stop
tamnora server --status
tamnora server --logs --follow
tamnora doctor                # verifica Node, casa, puerto, base y version nueva
tamnora update                # busca/instala una version nueva (reinicia el server)
tamnora autostart install     # arranque automatico del server y del acceso remoto
```

`tamnora server` corre en segundo plano y **sobrevive al cierre de la consola**
(puerto default `4517`). El navegador **no** se abre solo: `--web` lo hace
(también si el server ya está corriendo). La configuracion de la app vive en la
**casa** de Tamnora (override con `--home` o `TAMNORA_HOME`):

- Windows: `%APPDATA%\tamnora`
- macOS: `~/Library/Application Support/tamnora`
- Linux: `~/.config/tamnora`

> **Actualizar**: en `0.9.5+` la consola avisa cuando hay una version nueva y la
> instala con un click (el server se reinicia solo); un click en la version del
> topbar fuerza el chequeo. Por CLI, `tamnora update --yes` ahora **detiene el
> server antes de instalar** (en Windows libera los archivos) y lo reinicia. Si
> venis de **`0.8.0` o anterior** y "dice que actualizo pero sigue igual", hace una
> vez: `tamnora server --stop`, `npm i -g @danieltmn/tamnora@latest` y
> `tamnora server --start`. Verifica que `where tamnora` coincida con
> `npm root -g` (si no, hay dos instalaciones y el update toca la otra).

### Consola web

`tamnora serve` sirve la consola en `http://127.0.0.1:4517`. Las pestanas
principales son `chat`, `proveedores` y `ajustes`. En el chat:

- **Paneles laterales** de sesiones y archivos, colapsables desde cada panel (con
  un tirador en el borde para reabrirlos).
- **Pie** con modo, proveedor, modelo, estado y el **uso de contexto** del ultimo
  turno (`contexto 44% · 464k/1.0M`) con una barra que cambia de color.
- **`/new`** abre otra sesion en la **misma carpeta** de la sesion activa; el boton
  "+ nueva sesion" (y `/new` sin sesion) abre el selector de carpetas. La
  **carpeta predeterminada** se elige en Ajustes.
- **Actividad colapsable**: las tools de lectura (`read`, `list`, `glob`, `grep`,
  `fetch_url`, `git_*`) salen **plegadas** y al hacer click se ve el detalle
  (args + resultado); el volcado completo se pide bajo demanda.
- **Markdown con tablas e imágenes**: las respuestas renderizan tablas (`|`, con
  alineacion y celdas saneadas) e imágenes inline (`![alt](url)`, solo de
  orígenes permitidos, y las **imágenes del workspace**, servidas por
  `/api/files/raw`), mas botones flotantes para saltar al inicio/final del
  turno.
- **Acciones por mensaje**: copiar, editar, regenerar y borrar se agrupan en un
  menu `⋮`; el indicador de "pensando/trabajando" vive en el pie (`#sb-activity`).
- **Runs durables**: cerrar el celular o cortar la red **no cancela** el turno; al
  volver, la consola **reconecta** y reconstruye el progreso. Para cortarlo se usa
  el boton de detener (o `POST /api/sessions/:id/stop`), que ademas corta el stream
  del modelo y mata las tools de larga duracion (p. ej. `bash`) en curso.
- **Encolar o interrumpir**: si el agente esta trabajando, lo que envias queda en
  una **cola** visible y se manda al terminar. Para cortarlo y mandar el mensaje
  **ya**, usa el boton **interrumpir** (⚡) o **Ctrl/Cmd+Enter**: cancela el turno en
  curso y arranca el nuevo apenas se desenrolla.
- **Solo lo pedido (estricto)**: el toggle de la pestaña Agente (o `PUT
  /api/settings` con `strictScope`) hace que el agente se limite a lo solicitado,
  sin mejoras ni cambios extra; se combina con Plan o Build.
- **Audio**: un unico reproductor encola la narracion, el tool `speak` y la
  respuesta final, y reproduce de a uno con pausa y
  detener (Ajustes -> Voz).
- **Actualizar**: cuando npm tiene una version nueva aparece un banner para
  actualizar con un click; el server se reinicia solo.
- **Comandos**: el input muestra un menu al escribir `/` (`/new`, `/instrucciones`,
  `/evaluar-agents`, `/resumen`, `/audioresumen`, `/compact`, `/clear`, `/cwd`,
  `/port`, `/portkill`, `/procs-init`, `/static-server`, `/server-reload`,
  `/bridgereload`, `/autoskill`, `/help`). `/init` sigue andando como alias de
  `/instrucciones`.
- **Instrucciones que no crecen sin control**: `/evaluar-agents` mide `AGENTS.md`,
  muestra las secciones que lo inflan y arma un plan para partirlo (índice corto +
  detalle en `docs/` + reglas por path); no escribe nada hasta el OK, y con
  `/evaluar-agents aplicar` ejecuta el corte.
- **Capturas e imágenes**: el tool `screenshot` (con `name` guarda la captura
  además en el workspace) y el de generación de imágenes (`generate_image`)
  muestran la imagen inline en su tarjeta, `show_chart` dibuja gráficos de datos
  (barras, líneas o torta) como SVG, y las imágenes del workspace aparecen
  también inline en el chat.
- **Archivos**: el panel *estructura* administra el workspace: crear
  archivos/carpetas, editar con guardado, renombrar, **eliminar** (exige
  escribir la palabra «eliminar»), subir y descargar, con preview de imágenes y
  SVG en el visor.

### Memoria, reglas y automatizacion

- **Memoria durable** (`memory`): por proyecto en `<cwd>/.tamnora/memory/`
  (`MEMORY.md` índice + un archivo por tema). El agente la mantiene con la tool
  `memory` (`read`/`write`/`search`/`list`; `write` pide permiso) y se inyecta un
  resumen en el system prompt de cada corrida. Se edita en Ajustes → **Memoria**.
- **Reglas por path** (`.tamnora/rules/*.md`): archivos con frontmatter `paths:`
  (globs). Las que no tienen `paths` son estáticas (van siempre al prompt); las
  demás se inyectan en runtime cuando una tool toca un archivo que matchea, sin
  ensuciar el historial.
- **Tareas programadas** (Ajustes → **Tareas**): `every 30 m`, `hourly`,
  `daily 09:00` o cron (`0 6 * * 1`). Cada tarea es `agent` (un turno headless que
  reusa el historial y avisa por los canales) o `shell` (un comando permitido). El
  planificador corre en el server.
- **Deshacer**: antes de cada `write`/`edit` se guarda la versión previa del
  archivo; con **deshacer cambios** (menú `⋮` de cada respuesta) se restauran los
  archivos y se borra el turno del historial.

### UI interactiva

El agente no numera preguntas en el texto: cuando necesita decidir algo, usa un
componente que la consola dibuja.

- **Formulario** (`ask_user`): pausa el turno y devuelve las respuestas (texto,
  textarea, select o confirmar). En Telegram/CLI cae a una pregunta en prosa.
- **Botones** (`offer_choices`): opciones tappables; al tocar una se manda como tu
  mensaje (bifurcaciones A/B/C). No pausa el turno.
- **Checklist** (`show_plan`): pasos con estado (`pending`/`active`/`done`); es de
  solo lectura y el agente lo reemite para actualizarlo.

Los tres se renderizan en vivo y se reconstruyen al recargar la consola.

### Contexto y costo

- **Skills on-demand**: en vez de inyectar todas las skills, el prompt lleva un
  índice y el modelo carga el cuerpo con la tool `skill({ name })` (menos tokens
  por turno). `skills.mode: lazy` (default) o `eager`.
- **Auto-compactación**: si el historial no entra en el contexto del modelo, el
  server resume lo viejo y sigue con el resumen + lo reciente, sin borrar nada.
- **`max_tokens` por ronda** (`maxOutputTokens`) y **prompt caching** opt-in
  (`promptCaching`, `cache_control` en Anthropic y `prompt_cache_key` en OpenAI).
  Ambos se ajustan en la pestaña **Límites** de la consola o con `PUT /api/settings`
  (no solo por `tamnora.json`).

### Hooks y plugins

- **Hooks** (`hooks[]` en `tamnora.json`, p. ej. `[".tamnora/hooks/*.mjs"]`):
  observan el ciclo de vida (`run.start/end`, `tool.before/after`,
  `session.compacting/compacted`). Corren aislados y con los datos
  redactados. Es **opt-in explícito**: la presencia de archivos en el proyecto no
  ejecuta nada.
- **Plugins** (`plugins[]`, p. ej. `[".tamnora/plugins/*.mjs"]`): agregan **tools
  propias** al agente (expuestas como `plugin__<plugin>__<tool>`, con permisos).
  Igual que los hooks, solo se cargan desde la config.

### Autonomia: el agente consigue sus propias herramientas

Si al agente le falta una capacidad, **no se rinde: la busca o la crea**. Las
tools de administracion son parte de su toolbox:

| Tool | Qué hace |
|---|---|
| `search_mcp` / `install_mcp` | busca en el registro oficial de MCP y lo instala (verifica que arranque) |
| `install_mcp` | registra un MCP propio (JSON o `command`/`args`) |
| `install_skill` | crea una skill (markdown) con el contenido o desde una URL |
| `install_plugin` | crea un plugin `.mjs` con **tools propias** y lo recarga al instante |
| `install_agent` | registra un subagente (`AGENT.md`) para delegar tareas |
| `install_hook` | registra un hook que observa el ciclo de vida |

El agent lo **anuncia** en su prompt (sabe que puede hacerlo), asi que no se
declara bloqueado por una tool que no tiene.

- **Alcance**: cada MCP/skill/subagente es `global` (todos los proyectos) o de
  un proyecto (`scope: "project"`). Los de proyecto solo se activan en las
  sesiones de esa carpeta.
- **Permisos**: todo lo que instala pide permiso (`ask`). Podes preaprobar por
  tool en Ajustes → Agente → *permisos por herramienta*, con comodines:
  `permissions: { "install_skill": "allow", "mcp__*": "ask" }`.
- **Sin reiniciar**: plugins y hooks se recargan en caliente
  (`POST /api/plugins/reload`, `POST /api/hooks/reload`), asi que lo que crea el
  agente queda disponible en el turno siguiente.

Ver [`docs/autonomia.md`](docs/autonomia.md) para el diseño completo.

### Preview

La consola puede levantar un dev server declarado por el proyecto en
`.tamnora/procs.json` y abrir un tunel al puerto para verlo desde el celular.
No autodetecta nada: el proyecto declara **solo** los procesos que quiere ofrecer
(relativo al proyecto seleccionado) y solo se pueden lanzar los que pasan por la
allowlist `processes.allow`:

```jsonc
{ "processes": [
  { "label": "backend",  "dir": "backend",  "command": "node", "args": ["index.js"], "port": 3000 },
  { "label": "frontend", "dir": "frontend", "command": "npm",  "args": ["run", "dev"], "port": 5173 }
] }
```

Los puertos se consultan y se liberan desde el chat: `/port <puerto>` dice si esta
activo (y que PID lo usa) y `/portkill <puerto>` mata el proceso que lo escucha.

El visor de archivos tiene **vista previa**: `.html`/`.svg` se sirven con sus CSS,
JS e imagenes relativas, y `.md` se renderiza como markdown. Ambas vistas suman
selector de tamano (movil/tablet/laptop/pc/adaptable) y boton para maximizar.

### Login

```bash
tamnora user --name <n> --password <p>   # crea/cambia el usuario local
tamnora user                            # muestra el usuario
tamnora user remove                     # el server deja de pedir login
```

Con un usuario configurado, **todas** las rutas `/api/*` piden sesion (cookie
firmada + CSRF) y la landing pasa a ser el login real; sin usuario, el server
corre en modo local sin login. Al cambiar el usuario se detiene el server
(volvelo a arrancar con `tamnora server --start`).

### Acceso remoto

El acceso remoto usa **Tailscale** (VPN mesh privada, rapida y sin exponer nada a
Internet). El server sigue escuchando en `127.0.0.1`; `tailscale serve` publica
HTTPS dentro del tailnet y reenvia por loopback, asi que la consola y todas las
tools funcionan igual que en local, sin sincronizar datos (una sola base SQLite).

```bash
# 1. Instalar Tailscale en esta PC y en el dispositivo remoto (misma cuenta)
#    https://tailscale.com/download
tamnora user --name yo --password unaClaveLarga

# 2. Server + acceso remoto
tamnora bridge --start          # tailscale serve (URL + QR)
tamnora bridge --status         # https://<pc>.<tailnet>.ts.net
tamnora bridge --stop           # tailscale serve reset
```

`tamnora bridge --start` muestra la URL y un **QR** para abrirlo desde el celu.
Sigue protegido por el login del server: configura un usuario antes de exponerlo
(ver [`SECURITY.md`](SECURITY.md)).

El **arranque automatico** (`tamnora autostart install`, o `/inicio-automatico` en
la consola) levanta tambien el bridge, asi que el acceso remoto queda arriba en cada
inicio sin correr nada a mano. Si `tunnel.provider` es `none` (acceso remoto
apagado), instala solo el server.

El acceso remoto es solo por Tailscale: no hay tuneles publicos ni exposicion a
Internet.

### Telegram (canales de mensajeria)

Con un token de bot (`telegram.token` en `tamnora.json`, `app.json` o
`TAMNORA_TELEGRAM_TOKEN`) podes manejar el harness desde el chat. Cada chat mapea
a una sesion y el bot soporta:

- texto, **imagenes** (entrantes y salientes: el tool `screenshot` llega como foto)
  y **notas de voz** (transcripcion con `telegram.transcribeModel`, default
  `whisper-1`, via `POST {baseUrl}/audio/transcriptions`);
- aprobaciones `ask` con **botones inline** y una explicacion de lo que va a hacer
  el agente (`Permitir` / `Permitir todo` / `Denegar`); "Permitir todo" deja de
  preguntar por el resto de la sesion;
- el bot **solo manda audio cuando lo pedis** (tool `speak` o `/audioresumen`);
- comandos `/new`, `/resumen`, `/audioresumen`, `/status`, `/model`, `/provider`,
  `/mode`, `/stop`, `/help`;
- **notificaciones**: si un run de la consola pertenece a una sesion vinculada a un
  chat, el canal avisa el fin, los errores, los subagentes y los permisos.

`server/src/lib/channels/` define la interfaz (`stop`, `notify`); sumar otro
proveedor es implementarla.

### Correo (IMAP/SMTP)

Canal completo **sin dependencias ni URL publica**: consulta el buzon por IMAP
cada `pollSeconds` y contesta por SMTP en el mismo hilo (`In-Reply-To` /
`References`). Lo que escribe un **remitente autorizado** (`allowedFrom`) corre un
turno del agente y la respuesta llega como correo; los permisos `ask` se responden
con **SI** / **NO**. Se configura en Ajustes -> **Correo** (o `app.json` -> `email`):
servidores IMAP y SMTP, usuario, clave de aplicacion, remitentes autorizados,
carpeta y avisos. La clave nunca se muestra completa.

### WhatsApp

Avisos salientes por la **Cloud API oficial de Meta** (token + phone number id +
destinatarios, en Ajustes -> **WhatsApp**). No abre puertos ni tuneles. Los
mensajes entrantes no se reciben: Meta los entrega por un webhook HTTPS publico, y
el acceso remoto de este harness es solo por Tailscale.

## MCP

Los servidores MCP se configuran en `tamnora.json` (`mcp[]`) y soportan HTTP y
stdio. Las tools se exponen como `mcp__<servidor>__<tool>` y, si el servidor los
anuncia, tambien sus **recursos** y **prompts** (`list_resources`,
`read_resource`, `list_prompts`, `get_prompt`).

Los MCP stdio **no heredan `process.env`**: reciben un baseline minimo mas el
`env` declarado (`"KEY": "env:VAR"`), y sus resultados pasan por `redactSecrets`
(ver [`SECURITY.md`](SECURITY.md)). Para un servidor de confianza que necesite el
entorno completo, `"inheritEnv": true`.

Cuando hay **muchas** tools MCP, el harness no inyecta todos los esquemas en cada
turno: expone un **indice** y una tool router `mcp_call({ tool, args })`, y deja
solo las "calientes" con esquema completo (`mcpMode`: `auto` | `eager` | `lazy`;
`mcpPinned` fija tools o servidores enteros). Ademas, las tools MCP pasan por los
**mismos permisos** que las locales (default `ask`): se habilita por tool con
`permissions: { "mcp__postgres__query": "allow" }`. Se ajustan en Ajustes → MCP.

Desde Ajustes → MCP tambien hay un **catalogo de sugeridos** y busqueda en el
registro oficial (con autor, version, repo y estado oficial por resultado, y sin
repetir el mismo servidor por cada version publicada); se agregan deshabilitados
y los prendes cuando quieras.

## Tools

Tools locales confinadas al workspace (`read`, `list`, `glob`, `grep`, `write`,
`edit`, `bash`, `fetch_url`), de navegador (`screenshot`, `console_errors`,
`preview_url`), de voz (`speak`), de interfaz interactiva (`ask_user`,
`offer_choices`, `show_plan`), de visualizacion (`show_chart`, `generate_image`),
de Git (`git_status`, `git_diff`, `git_log`, `git_commit`) y de conocimiento
(`memory`, `skill`), con permisos
`allow`/`ask`/`deny` por tool o por patron.

`bash` esta **endurecido**: un piso de seguridad **deniega** los comandos
catastroficos (`rm -rf /`/`~`, fork bomb, `mkfs`, `dd of=/dev/`, formatear/borrar
una unidad) aunque la politica sea `allow`, marca como `ask` los irreversibles
(`git push --force`, `git reset --hard`) y el shell **no hereda** las variables con
nombre de credencial (`scrubEnv`), asi que no filtra tus API keys.

`fetch_url` lee URLs (HTML a texto) y avisa cuando un sitio exige JavaScript o
esta detras de Cloudflare; para esos casos las tools `screenshot` / `console_errors`
usan el **Chrome/Edge/Chromium del sistema** como navegador headless (sin
dependencias): sacan una captura PNG y recolectan los errores de consola. Para
automatizacion mas completa, registra un MCP (por ejemplo Playwright).

## Subagentes

El agente puede delegar una subtarea con la tool `task`: lanza un **subagente**
con contexto y toolset propios (solo lectura por defecto, modo `plan`) y devuelve
un resumen. En la consola la actividad del subagente se anida en una tarjeta
plegable; el limite de rondas se ajusta con `agents.maxRounds`. La tool `task`
tambien esta disponible en modo `plan` (exploracion delegada).

## Documentacion

- [`CHANGELOG.md`](CHANGELOG.md) — historial de versiones.
- [`AGENTS.md`](AGENTS.md) — arquitectura del harness, tools, MCP y
  convenciones.
- [`docs/autonomia.md`](docs/autonomia.md) — cómo el agente consigue sus propias
  herramientas (MCPs, skills, plugins, subagentes, hooks).
- [`harness/tamnora.example.json`](harness/tamnora.example.json) — plantilla de
  configuracion.
- [`SECURITY.md`](SECURITY.md) — modelo de amenaza y reporte de vulnerabilidades.

> El chat SPA (Tamnora Chat) vive en su propio repositorio: `tamnora-chat`.

## Versiones

El proyecto sigue [Versionado Semantico](https://semver.org/lang/es/). Cada
version se documenta en [`CHANGELOG.md`](CHANGELOG.md) y se publica como un tag
`vX.Y.Z` en git mas `npm publish`.

## Desarrollo

```bash
pnpm install
pnpm tamnora        # REPL de terminal
pnpm serve          # consola web
pnpm mock           # proveedor local de prueba (OpenAI-compatible + Ollama)
pnpm test           # tests (node:test)
pnpm lint           # ESLint
```

## Licencia

MIT.
