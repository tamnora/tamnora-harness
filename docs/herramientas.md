# Tools locales, UI interactiva y navegador

> Movido de `AGENTS.md`. La tabla de tools y lo que necesita el cliente para dibujarlas (formularios, botones, checklist, navegador headless).

## Tools locales

Tools confinadas al **workspace** (`harness/packages/core/src/tools/`), con guarda
de rutas (`resolveInRoot`: lexica **y** sobre `fs.realpath`, asi un symlink del
workspace no puede apuntar afuera) y permisos:

| Tool | Que hace |
|---|---|
| `read` / `list` / `glob` / `grep` | explorar y leer el workspace |
| `read_document` | texto de un documento de oficina del workspace: **`.docx`** (párrafos y filas de tabla), **`.xlsx`** (celdas por hoja, con las fechas por `numFmt`) o **`.pdf`** (texto por página: streams con zlib y la CMap `/ToUnicode` de cada fuente). `sheet` (nombre o número) para elegir hoja, `page` para una página del PDF, `limit` para el tope de líneas. Un PDF **escaneado** (solo imagen) no tiene texto: se avisa, no hay OCR. Parseo propio en `core/src/office/`, sin dependencias (`allow`) |
| `read_outer` (seudo-tool) | leer un **proyecto vecino**: un path fuera del workspace pero dentro de la carpeta que lo contiene. La consulta el registry, no el modelo: la tool real (`read`/`read_document`/`list`/`glob`/`grep`) pide permiso con este nombre y la ruta pedida. Default `ask`; `deny` la bloquea y `allow` la preaprueba |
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
| `db_schema` | ayuda memoria de la **estructura de la base** del proyecto (`.tamnora/db-schema/schema.json` + `schema.md`): `read` / `table` / `remove_table` / `column` / `drop_column` / `relation` / `import_sql` (dump `CREATE TABLE` desde `sql` o desde un `.sql` del workspace con `path`, en modo `merge` o `replace`); `read` = `allow`, el resto `ask`. El JSON conserva el formato del diseñador visual (`tables[].{id,name,x,y,columns}`, `fk = {tableId, columnId}` en la columna), y el índice se inyecta acotado en el system prompt. Se revisa en la pestaña **schema** del panel derecho (el canvas se amplía en un modal) |

## UI interactiva (formularios)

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

## Navegador headless

`core/src/browser/` maneja el Chrome/Edge/Chromium del sistema por el protocolo
DevTools (CDP) sobre el **WebSocket global de Node 22+** (sin dependencias,
`findBrowserPath`; `TAMNORA_BROWSER` forca la ruta). `fetch_url` es un GET crudo y
no ejecuta JS; esto cubre las webs con JavaScript. En Android (`browserCandidates('android')`)
busca el `chromium` de Termux en `$PREFIX/bin` y lo lanza con `--no-sandbox`.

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
