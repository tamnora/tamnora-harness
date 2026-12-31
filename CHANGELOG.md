# Changelog

Todos los cambios relevantes de este proyecto se documentan en este archivo.

El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/)
y el proyecto usa [Versionado Semantico](https://semver.org/lang/es/).

## [0.30.21] - 2026-12-31

### Agregado

- **Fecha y hora en cada mensaje del chat**: la fila de la etiqueta (`.msg-label`)
  lleva el sello `.msg-time` a la derecha —`31/12 15:29`, en 24 h y con dos
  dígitos— y la fecha completa con año y segundos en el `title`. Sale de
  `messageTime` / `messageTimeTitle` (`public/chatFormat.js`, puro y testeado: se
  arma a mano porque `es-AR` daba `5/1` y «p. m.»). El historial usa el
  `createdAt` de la fila (`getMessagesPage` lo incluye y `GET /api/sessions/:id`
  pide `withDates: true`; el historial que va al modelo **no** lo lleva) y lo que
  se dibuja en el turno usa la hora del momento; un mensaje sin fecha (historial
  viejo) queda **sin sello**. Lo miden `test/chatFormat.test.js`,
  `test/consolePanes.test.js` y una aserción de `createdAt` en
  `core/test/storage.test.js`.

## [0.30.20] - 2026-12-31

### Agregado

- **Adjuntos que no son imagen en el chat** (pdf, docx, xlsx, zip…): el chat
  solo podía mandar imágenes como datos, así que el resto se **sube al
  workspace** con `POST /api/files/upload` a `adjuntos/<nombre>`
  (`uploadAttachment` en `public/chat.js`; si el nombre está tomado suma `-2`,
  `-3`…). El composer los muestra como **chip** (tipo, nombre, tamaño, ✕) y el
  mensaje lleva el aviso de `attachmentNote`/`withAttachmentNote`
  (`public/chatFormat.js`, puro y testeado): la lista de rutas y «Leelos con
  read_document». El `<input id="image-input">` ya no filtra por `accept`, y
  pegar o arrastrar atiende cualquier archivo. La subida crea la carpeta destino
  si no existe (`routes/files.js`).
- **El scroll del chat sigue al final sólo si la persona está al final**:
  mientras sube a leer, los mensajes que llegan **no le mueven la vista** (antes
  cada token la devolvía al final). El `scroll` de los paneles anota si quedó
  pegada abajo (`trackScrollFollow`), `scrollMessages` respeta ese estado y se
  reengancha al volver al final, con el botón *ir al final*, con su propio
  mensaje o con la respuesta de un comando (`{ force: true }`). Al abrir una
  sesión se mide con el panel ya visible (`showPane`). Lo mide
  `test/consolePanes.test.js`.

### Corregido

- **En móvil los textos largos ya no se pasan del viewport**: los botones de las
  tarjetas de opciones (`offer_choices`, `.choice-btn`) heredaban el
  `white-space: nowrap` de `.btn` y una opción larga medía 432 px en 390; ahora
  el texto envuelve y el botón no pasa el ancho de la tarjeta. El nombre de una
  tool MCP larga (`.tool-name`) tampoco empuja la fila: se recorta con elipsis.
- Los adjuntos que sube el chat (`adjuntos/`) quedan fuera de git: son
  documentos de la persona, no del repo.

## [0.30.19] - 2026-12-31

### Agregado

- **`background: true` en el `AGENT.md` de un subagente**: ese subagente va
  **siempre** en segundo plano (job) cuando el `task` no trae `background`, así
  delegarle no bloquea la conversación (`docs/coordinador.md`,
  `docs/subagentes.md`). El argumento se normaliza (`asBool`): `true`, `"true"`,
  `1`, `"si"`, `"yes"`, `"on"` son segundo plano; lo que no se reconoce es `false`.
  El argumento explícito de la llamada manda sobre la declaración.
- **Tilde «en segundo plano» en el modal de subagentes** (panel derecho → config →
  subagentes): el campo se carga, se guarda en el `AGENT.md` y la lista lo muestra.
  `PUT /api/agents/:id` lo conserva cuando el cuerpo no lo trae (antes guardar desde
  la consola lo borraba).
- **Visor de imágenes del chat** (`public/imageViewer.js`, `#image-modal`): toda
  imagen de la conversación —adjunto del usuario, imagen del markdown del agente y
  captura o imagen generada por una tool— se abre en un modal con **zoom** (±,
  rueda, doble clic, teclas `+`/`-`/`0`, 1:1), **maximizar** y **arrastre** para
  moverla ampliada. Antes la captura abría la imagen en otra pestaña.
- **Iconos en el menú de ⋮** (chat · resumen · proveedores · tareas · ajustes) y en
  las **pestañas de Ajustes** (Agente, Sesiones, Límites, Perfil, Voz,
  Transcripción, Telegram, Correo, WhatsApp, Apariencia).
- El botón de **⋮** queda pegado al de **tema** en la cabecera (orden: buscar ·
  sliders · ⋮ · tema).

### Corregido

- La descripción del parámetro `background` de la tool `task` dice que omitirlo
  hereda lo que declare el `AGENT.md` del subagente (antes el modelo no tenía cómo
  saberlo).
- `jobs.test.js`: parámetro sin usar que rompía `pnpm lint`.

## [0.30.18] - 2026-12-31

### Agregado

- **El coordinador avisa solo cuando termina un trabajo** (tanda 3, ver
  [`docs/coordinador.md`](docs/coordinador.md)): al cerrar un trabajo en segundo
  plano, si la sesión quedó libre, el agente corre un **turno corto** con el
  resumen como disparador y lo cuenta en la conversación. Es acotado a propósito:
  no puede lanzar trabajos nuevos (si no, sería un bucle) y tiene tope de rondas.
  Con `jobs.report: 'manual'` (Ajustes → Límites) no hay auto-turno: el resumen
  espera en el hilo. Si el trabajo termina mientras el turno del coordinador sigue,
  espera a que la sesión quede libre.
- **Topes de los trabajos en Ajustes** (tanda 4): bloque **Trabajos en segundo
  plano** en Ajustes → Límites con los seis topes (activos por sesión, en todo el
  harness, por turno, por sesión, duración en minutos y tokens por sesión) y el
  modo de reporte. Se guardan en `jobLimits` / `jobReport`
  (`PUT /api/settings { jobs }`), pisan a `config.jobs` y se aplican **en el acto**
  (`jobs.limits` se lee en vivo, sin reiniciar). `0` = sin tope.
- **Versión del harness en móvil**: en pantallas angostas la versión de la cabecera
  se ocultaba y no había forma de verla. Ahora aparece en el menú de ⋮
  (`versión vX.Y.Z`), y se mantiene al día con `/api/health` y con el chequeo
  manual (`forceUpdateCheck`).

### Corregido

- Los **permisos `ask` de un trabajo en segundo plano** ya se ven y se aprueban sin
  turno abierto: quedan en `/api/state` (`permissions`), la consola cuelga la
  tarjeta del pane de la sesión y se resuelven con `POST /api/permissions/:id`
  (mismo endpoint). Lo cubre un test nuevo.

## [0.30.17] - 2026-12-31

### Agregado

- **Barra de trabajos en la consola** (tanda 2 del coordinador, ver
  [`docs/coordinador.md`](docs/coordinador.md)): sobre el composer sale un renglón
  por trabajo en segundo plano activo — título, tiempo, agente y si escribe o solo
  lee — con su botón **detener** y uno de **detener todos**. Se pinta con
  `/api/state` (campo nuevo `jobs`, así se recupera si la tablet se durmió) y al
  instante con los eventos `job_start`/`job_end` del canal global; muestra los
  trabajos de la pestaña activa. El texto puro vive en `public/jobsFormat.js`
  (`jobElapsed`, `jobText`, `jobsReport`), testeado sin DOM.
- **`/jobs` y `/jobs stop`**: lista los trabajos activos, los últimos terminados y
  los topes vigentes; con `stop` los detiene a todos (el kill switch desde el chat).

## [0.30.16] - 2026-12-31

### Agregado

- **Trabajos en segundo plano: un agente coordina y otros trabajan** (ver
  [`docs/coordinador.md`](docs/coordinador.md)). `task` suma `background: true`:
  arranca el subagente, devuelve su id **al instante** y la sesión queda libre, así
  se puede seguir conversando mientras el trabajo avanza. El job tiene su **propio
  `AbortController`** (si heredara el del turno padre, cerrar la ronda lo mataría),
  su tope de tiempo y su presupuesto. Al terminar, el **resumen entra a la sesión
  como mensaje** (`name: 'job'`), el coordinador lo ve en su próximo turno y la
  consola lo muestra. Sin `background`, `task` sigue síncrono como siempre.
- **Barandas contra la multiplicación de agentes** (`server/src/lib/jobs.js`): sin
  anidamiento (un job no tiene `task`), topes de **activos por sesión** (2), **en
  todo el harness** (4), **por turno** (3), **por sesión** (20), **duración máxima**
  (15 min) y **tokens** por sesión (0 = sin tope), **un solo job escribiendo por
  workspace** y kill switch. Los topes **rechazan con texto para el modelo** («tope
  alcanzado: 2 activos…»), no encolan en silencio: el coordinador lo lee, lo explica
  y sigue la conversación. Ajustables en `tamnora.json` → `jobs`.
- **Rutas de trabajos**: `GET /api/jobs` (`active` + `recent` + topes),
  `POST /api/jobs/:id/stop` y `POST /api/jobs/stop-all` (kill switch). El canal
  global (`/api/events`) suma `job_start`/`job_end` y `snapshot.jobs`, y al apagar
  el server los jobs se detienen y se espera su cierre como con los runs.
- `agents` suma columnas (`background`, `stop_reason`, `tokens_in/out`,
  `finished_at`, `meta`), con migración aditiva para las bases existentes, y
  `clearSessionEvents` borra solo los eventos del turno (`agent_id IS NULL`) para
  que los de un job sobrevivan al turno siguiente.

## [0.30.15] - 2026-12-31

### Agregado

- **Tamnora corriendo en una tablet Android (Termux)**, sin servidor en otra
  maquina: `harness/scripts/install-termux.sh` lo instala en un comando
  (`nodejs-lts`, `git` y `openssl`, verifica el piso de Node >= 22.13, corre
  `npm i -g @danieltmn/tamnora` y `tamnora doctor`). El paso a paso, los limites y
  que falta confirmar estan en [`docs/android-termux.md`](docs/android-termux.md).
- **Soporte Android en el codigo**: `openerFor` usa `termux-open-url` en Android
  (`tamnora server --web` abre Chrome); `browserCandidates('android')` busca el
  `chromium` de Termux en `$PREFIX/bin` y se lanza con `--no-sandbox
  --disable-dev-shm-usage`; `tamnora autostart install` deja
  `~/.termux/boot/tamnora.sh` (`termux-wake-lock` + `server --stream`, chmod 700),
  que corre el complemento Termux:Boot (el bridge no tiene entrada: en Android no
  hay `tailscale serve`).

## [0.30.14] - 2026-12-24

### Corregido

- **El PDF no se veía en la tablet ni en el móvil**: el visor lo mostraba en un
  `<iframe>` con `application/pdf`, que en escritorio dibuja el lector del
  navegador, pero **Chrome en Android no tiene visor de PDF** y ahí quedaba en
  «este contenido está bloqueado» (el archivo llegaba bien: se veía el nombre y el
  tamaño). Ahora lo dibuja **pdf.js** en un `<canvas>`, así que se ve en cualquier
  dispositivo, también entrando por el túnel. La librería va **vendorizada** en
  `public/vendor/pdfjs/` (4.10.38, Apache-2.0, `pdf.min.mjs` + `pdf.worker.min.mjs`,
  ~490 KB comprimidos): no se agrega ninguna dependencia a `package.json` y la CSP
  de la consola ya la permite. El visor suma una barra con **‹ página / total ›**
  (`#pdf-prev` / `#pdf-next`), dibuja al ancho del visor con la densidad de la
  pantalla y libera el documento al cerrar el modal. Los bytes se bajan con `fetch`
  del mismo origen desde `GET /api/files/raw` (el PDF se sigue sirviendo inline,
  con su nombre).

## [0.30.13] - 2026-12-24

### Agregado

- **Ver los PDF en el visor de archivos**. Un `.pdf` caía en el aviso de binario
  (el server respondía 415 en el preview de texto) y solo se podía **descargar**.
  Ahora `GET /api/files/raw` sirve los PDF **inline**, con su nombre en el
  `Content-Disposition`, y el visor los muestra con el lector del navegador en un
  `<iframe>` propio, sin `sandbox` (Chrome no dibuja un PDF en un marco aislado) y
  con el alto de las demás vistas previas. Ahí no hay pestañas de código ni
  imprimir/exportar a PDF, porque el archivo ya es un PDF. Anda igual en local y
  por el túnel de tailscale (el `serve` entra por loopback, así que el guard local
  sigue confiando).
- **El perfil guarda cómo llamás al agente** (`assistant`). Se edita en
  Ajustes → Perfil (primer campo, *cómo querés que me llame*) y se inyecta en un
  bloque propio `## Cómo te llaman`, **arriba** de `## Sobre el usuario`, en el
  system prompt de todas las corridas. Viaja por el `GET/PUT /api/profile` de
  siempre, así que no hace falta recargar nada.

## [0.30.12] - 2026-12-23

### Agregado

- **`read_document`: leer `.docx`, `.xlsx` y `.pdf` sin dependencias**. `read`
  los levantaba como UTF-8 y devolvia el ZIP crudo, asi que una planilla, un
  documento de Word o un PDF no se podian leer. Ahora una tool nueva saca el
  texto con Node puro (`core/src/office/`): un lector ZIP propio con `zlib`, los
  parrafos y las filas de tabla del docx, las celdas por hoja del xlsx (con las
  **fechas** convertidas por `numFmt`) y el texto por pagina del pdf — streams
  inflados y la CMap `/ToUnicode` de cada fuente, rearmando espacios y saltos con
  las posiciones. `sheet` elige la hoja (por nombre o numero), `page` una pagina
  del PDF y `limit` corta la salida. Un PDF **escaneado** (solo imagen) no tiene
  texto: se avisa, no hay OCR. Es de **solo lectura** (`allow`), esta en los modos
  Plan y Voz, y usa `read_outer` como `read` (puede leer un proyecto vecino).
- **Colores ANSI en el modal de logs de `procs`**: `npm run build` (Vite) escribe
  codigos de escape en el stdout aunque el server lo lea por un pipe — en Windows
  siempre, porque `picocolors` asume color en `win32` sin mirar `isTTY` — y en el
  `<pre>` se veian como `[36m` con un caracter de control adelante. `public/ansi.js`
  los interpreta (SGR 0-9, 30-37/40-47, 90-97/100-107, **256** y **truecolor**;
  descarta el resto de las CSI y las OSC) y `renderProcLog` (`explorer.js`) arma
  **nodos** con `textContent`, nunca `innerHTML`: un `<span>` por tramo con la
  clase de su color, o el RGB en linea si no es de la paleta de 16. La paleta
  `--ansi-*` esta en los dos temas y se lee sobre el fondo de los logs.

## [0.30.11] - 2026-12-23

### Corregido

- **El composer en movil no se podia ocultar con el agente trabajando**: el
  despliegue automatico se sumaba con `||` al booleano del boton de 3 puntos
  (`composerToolsOpen || busy || cola || adjuntos`), asi que con un turno en curso
  el composer quedaba siempre abierto y tocar los 3 puntos no hacia nada. Ahora
  `composerToolsOpen` es **tri-estado** (`null` = automatico, `true`/`false` = lo que
  eligio la persona) y la eleccion manda siempre; la regla pura vive en
  `composerCompact` (`public/chatFormat.js`) y el `aria-expanded` se aplica con el
  estado efectivo.
- **Tests de consola**: el guion del composer usa una sesion real del server y
  reafirma el estado (sesion activa + turno en curso) antes de medir, sin `await`
  en el medio. En la suite completa —archivos en paralelo, Chrome cargado— el
  arranque asincronico de la consola podia cambiar la sesion activa entre el
  `setWorking` y el `submit`, y el test se caia por tiempo.

### Cambiado

- **El composer en movil es un cajon manual**: lo unico que lo abre solo son los
  **adjuntos** (es lo unico que exige una accion: ver la vista previa y sacarlos).
  El **turno en curso** y la **cola** ya no lo despliegan: colapsado se siguen viendo
  el boton de detener, el de interrumpir y el cartel de la cola, y abrirse solo le
  comia la pantalla al chat justo cuando el agente trabaja. Se abre con los 3 puntos
  (que ahora abren y cierran con el turno corriendo).
- **Al enviar, el composer se oculta solo**: `sendMessage` (enviar y encolar) y
  `sendInterrupt` (⚡ / Ctrl+Enter) lo cierran, asi el turno queda a la vista.

## [0.30.9] - 2026-12-23

### Agregado

- **Canal de correo (IMAP/SMTP), sin dependencias ni URL publica**: el buzon se
  consulta cada `pollSeconds` (default 30) y las respuestas salen por SMTP en el
  mismo hilo (`In-Reply-To` / `References`), igual que Telegram hace long polling.
  Lo que escribe un **remitente autorizado** (`allowedFrom`, lista blanca) crea o
  retoma la sesion y corre un turno del agente; el agente recibe **solo lo que la
  persona escribio** (se recorta la cita y la firma) y la respuesta llega como
  correo con el nombre del proyecto y la linea de cierre del turno. Un remitente
  no autorizado se ignora en silencio (no se contesta ni se ejecuta nada).
  Clientes propios en `lib/channels/email/`: `imap.js` (LOGIN, CAPABILITY, SELECT,
  UID SEARCH/FETCH/STORE y STARTTLS si el servidor lo anuncia), `smtp.js` (EHLO,
  STARTTLS, AUTH LOGIN, DATA con dot-stuffing) y `mime.js` (puro: headers plegados,
  multipart, base64/quoted-printable, RFC 2047, charset, citas y armado del
  mensaje saliente). Se configura en Ajustes -> **Correo**
  (`PUT /api/channels/email`) con `POST /api/channels/email/test` para probar la
  sesion IMAP. La clave se guarda en `app.json`, se devuelve enmascarada y entra
  en el redactado de secretos.
- **Permisos `ask` por correo**: como el correo no tiene botones, el agente pide
  el permiso con una frase que explica que va a hacer y la persona responde
  **SI** o **NO** (una sola palabra en el cuerpo, vence a los 5 minutos). El turno
  espera en el broker de aprobaciones mientras el loop sigue consultando el buzon.
- **Canal de WhatsApp (avisos salientes)** por la Cloud API oficial de Meta:
  token + phone number id + destinatarios (numeros solo con digitos, separados por
  coma). No abre puertos ni tuneles; los mensajes entrantes no se reciben porque
  Meta los entrega por un webhook HTTPS publico. Se configura en Ajustes ->
  **WhatsApp** (`PUT /api/channels/whatsapp`, `POST /api/channels/whatsapp/test`).
- **`GET /api/channels` devuelve los tres canales** (`telegram`, `email`,
  `whatsapp`) y los nuevos se recargan en caliente al guardar, como Telegram.
- Ajustes suma las secciones **Correo** y **WhatsApp** (con su lugar en la
  busqueda y en la palette).

## [0.30.8] - 2026-12-23

### Agregado

- **Nombre de la app instalada (PWA) por PC**: `/manifest.webmanifest` ya no es un
  archivo fijo. El server lo arma en runtime con `appName` de `app.json` o, si esta
  vacio, con el nombre de la PC (`os.hostname()`): `name` = `Tamnora Harness · <PC>`
  y `short_name` = `<PC>`, que es la etiqueta del icono. Asi dos PCs ya no dejan dos
  iconos con el mismo nombre en el mismo telefono. Se sirve con `no-cache` + `ETag`
  (con `--static` el manifest sigue siendo el del usuario).
- **Ajustes -> Apariencia: campo "nombre de la app"** (`PUT /api/settings { appName }`)
  para ponerle el nombre que se quiera al icono; vacio vuelve al nombre de la PC.

## [0.30.7] - 2026-12-22

### Agregado

- **Consola en movil con apariencia limpia** (bloque *movil limpio* de
  `styles.css`, `max-width: 820px`): el tema claro pasa a lienzo blanco (el oscuro
  conserva su paleta), el topbar pierde la barra y sus accesos son circulos de
  42 px con relieve suave, el inicio queda como un saludo centrado con las
  sugerencias en tarjetas y el composer es una sola tarjeta blanca con el texto
  sin borde (el foco se marca en la tarjeta). El escritorio no cambia.

### Cambiado

- **En movil, escribir ya no despliega el composer**: las pills y el estado
  (carpeta, objetivo, modo, modelo, adjuntar, dictar, esfuerzo, `listo ·
  contexto`) salen solo con el boton de 3 puntos, o cuando hay algo que mostrar
  (adjuntos, cola, turno en curso).
- **Con las herramientas desplegadas el texto va primero**: las pills de contexto
  quedan debajo del texto y de los botones en vez de empujarlo hacia abajo.

## [0.30.6] - 2026-12-17

### Cambiado

- **El informe de una corrida se lee como el informe de gestión de Luma**: sans
  `Segoe UI`, titular y secciones en azul con filete debajo, columna de lectura
  de 660 px (la caja de una A4 con márgenes de 16 mm), tablas con la cabecera en
  azul y citas en caja. Se van la serif, el capitular y el titular centrado; en
  pantalla los colores siguen el tema.

### Agregado

- **PDF del informe**: botón en la ventana de lectura (`#run-modal-pdf`) que baja
  el informe como A4 —hoja blanca y azul marino, ficha en grilla, `@page` de
  20/16/18/16 mm y la cabecera de las tablas repetida al cortar— con el nombre
  de la tarea y el día (`informe-<tarea>-<día>.pdf`). Lo imprime el Chrome
  headless del server (`POST /api/files/pdf`), sin pasar por el diálogo de
  imprimir.

## [0.30.5] - 2026-12-16

### Cambiado

- **La vista de Tareas se lee como un árbol**: a la izquierda cada tarea abre un
  acordeón con sus corridas colgando (solo la elegida está desplegada; el caret la
  pliega sin soltar la selección) y a la derecha queda la tarea elegida arriba, la
  corrida seleccionada debajo en cuatro cajas —fecha, estado, duración y tokens— y
  el informe ocupando el resto. Se fue la columna aparte de corridas.
- **El informe de una corrida se lee en el panel**: al elegir una corrida ya no
  salta la ventana de lectura; el botón de ampliar de la cabecera la abre (es el
  mismo `#run-modal`, con el informe a todo el ancho).

## [0.30.4] - 2026-12-15

### Agregado

- **`/db-structura`** (alias `/db-schema`): comando de la consola con prompt fijo
  (`DB_STRUCTURE_PROMPT` en `public/chat.js`) que le pide al agente armar o
  actualizar el esquema con la tool `db_schema` —leer lo que hay, importar el DDL
  si existe, revisar columnas y relaciones, no tocar el código de la app—. Está en
  el menú `/` y en la palette (Ctrl+K), y el agente no queda libre para improvisar:
  el prompt le marca el orden de las acciones y que pregunte lo dudoso.
- **El canvas del esquema se lee mejor**: el toolbar trae la **leyenda** de marcas
  (PK / NN / UNIQUE / → FK) y el atajo del zoom; la fila de una columna con FK va
  en **dos líneas** (antes la referencia se salía de la tarjeta y el nombre quedaba
  cortado en `asi…`); y con el puntero sobre una tarjeta se **resaltan sus
  relaciones**, se atenúan las ajenas y las tablas conectadas quedan con el borde
  del acento. Al soltar un arrastre el foco vuelve a la tabla que queda debajo del
  puntero (`elementFromPoint`, porque durante el arrastre no hay `pointerenter`).
- **Los backoffs del agente por objetivo se configuran**: `tamnora.json` →
  `objective: { attemptBackoffMs, verifyBackoffMs }` (defaults del core). Lo pasan
  el chat HTTP, el scheduler y Telegram; los tests lo ponen en cero.
- **`TAMNORA_TEST_SIN_NAVEGADOR=1 pnpm test`**: saltea los 26 archivos que abren
  Chrome. La suite pasa de ~6 min a ~45 s para el loop de desarrollo; `pnpm test` a
  secas y la release siguen corriendo todo.

### Cambiado

- **Los botones táctiles de 40 px dependen del layout, no del puntero**: estaban
  colgados de `pointer: coarse`, así que una pantalla táctil ancha (portátil con
  touch, tablet en horizontal) tenía los botones del topbar más grandes que en
  escritorio. Ahora el alto va con el bloque angosto (`max-width: 820px`) y el
  bloque táctil conserva los campos a 16 px para que iOS no haga zoom al enfocar.
- **La suite corre más rápido**: el análisis de ciclos de los módulos de la consola
  era cuadrático (61 s → 0,4 s) y dos tests de objetivos se llevaban 70 s en
  esperas (ahora 4 s). Además los tests que esperaban con `sleep` fijo ahora
  esperan a que la condición se cumpla (boot de la consola, datalist del server
  estático, posiciones del auto layout).
- Cada test tiene **tope de 120 s** (`--test-timeout`): si un test de navegador se
  cuelga, la corrida termina con exit 1 en vez de quedar trabada. Del lado del
  navegador, `CdpConnection.send` rechaza a los 30 s y `captureScreenshot` ya no se
  traga el error del `preScript`.
- Los argumentos de quien invoca (`pnpm test --test-name-pattern=…`) van antes del
  glob: después, Node los tomaba como archivos de test.

### Corregido

- **El spinner de la pestaña giraba para siempre**: si el stream del run se
  perdía (red, túnel, una pestaña en segundo plano) el `finally` que apaga el turno
  nunca corría y la sesión quedaba con el `.tab-spinner` girando aunque
  `/api/state` ya dijera que no hay run. Ahora `applyState` apaga el turno con
  `toDetach`, con 2 s de gracia para no cancelar un turno recién marcado (la consola
  pone `working` antes de que el POST llegue al server).
- **Botones descentrados en el esquema**: los de zoom (`−` / `+`) tenían el glifo
  pegado a la izquierda porque `.dbschema-toolbar .btn` (flex) le pisaba el
  `display: grid` de `.btn.icon`; y un `<svg>` sin tamaño propio dentro de un `.btn`
  se estiraba hasta el ancho libre (el icono de *ampliar* medía 47 px en un botón
  de 67 de alto). Medido en el navegador: el glifo de zoom pasó de 1/26 px de
  márgenes a 13-14 / 13-14.

## [0.30.3] - 2026-12-14

### Agregado

- **El esquema de la base se ve en grande y a mano desde el chat**: la pestaña
  *Base de datos* de Ajustes suma **ampliar**, que abre el mismo canvas
  arrastrable en un modal grande (`#dbschema-modal`) y además se puede
  **maximizar** a pantalla completa. No hay dos canvas: los nodos del panel se
  mudan al modal al abrir y vuelven a su lugar al cerrar, así que arrastrar las
  tarjetas, el zoom, el auto layout y el guardado de posiciones son los mismos
  de siempre. La tool `db_schema` deja en el chat una tarjeta con el motor, el
  conteo de tablas/columnas/relaciones, los nombres de las tablas y un botón
  **ver esquema** que abre ese modal, también al recargar la sesión.
- **El visor de archivos exporta un PDF A4 de verdad**: el botón **pdf** ya no
  abre el diálogo de imprimir; la consola manda el documento imprimible a
  `POST /api/files/pdf` y el server lo imprime con el Chrome/Edge headless
  (`printPdfFromHtml`), con el `<base>` del HTML y la cookie de la request para
  que las imágenes sigan resolviéndose, y el blob se descarga con el nombre del
  archivo abierto.
- **El arranque automático levanta también el bridge**: `tamnora autostart
  install` (y `/inicio-automatico`) incluye el bridge cuando el acceso remoto
  está habilitado (`tunnel.provider` distinto de `none`): una segunda línea en
  el `autostart.vbs` de Windows, `net.tamnora.bridge.plist` en macOS y
  `tamnora-bridge.service` en Linux (`RestartSec=30`). `remove` y `uninstall`
  borran también la entrada del bridge y `GET /api/autostart` expone
  `remote`/`remotePath`.

### Cambiado

- **Los botones del visor de archivos son iconos** (pestañas código/vista
  previa, ajustar, editar, guardar, imprimir, pdf, descargar, renombrar y
  eliminar), con el texto en `title`/`aria-label` y el glifo centrado: una regla
  propia de `.file-actions .btn.icon` deja de pisarles el padding.

## [0.30.2] - 2026-12-14

### Agregado

- **El visor de archivos imprime y exporta a PDF la vista previa**: con una vista
  previa abierta (markdown, HTML o imagen) el visor suma **imprimir** y **pdf**,
  que arman el documento en un marco oculto (`printFilePreview`) y abren el
  diálogo del sistema, donde el destino *Guardar como PDF* propone el nombre del
  archivo. El markdown se imprime con sus tablas y sobre hoja blanca (no con el
  tema oscuro de la consola ni el CSS de la página), el HTML tal cual lo sirve
  `/api/preview/:id/*` con su base para que resuelvan las rutas relativas y la
  imagen desde `/api/files/raw`. El marco lleva `script-src 'none'`: el JS de la
  página previsualizada no corre al imprimir.
- **Los archivos binarios se pueden descargar**: un `.xlsx`, un `.pdf` o un
  `.zip` no se pueden previsualizar y antes el click en el árbol solo dejaba el
  error en el pie del explorador. Ahora el visor abre igual
  (`openBinaryPreview`), con el aviso en lugar del texto y **descargar**,
  renombrar y eliminar a mano.

## [0.30.1] - 2026-12-14

### Agregado

- **El agente guarda el esquema de la base** (tool `db_schema`): una ayuda memoria
  de cómo está compuesta la base del proyecto en `.tamnora/db-schema/`, con
  `schema.json` como fuente de verdad y `schema.md` como índice derivado agrupado
  por prefijo (`crm_*` → `crm`). Acciones: `read`, `table`, `remove_table`,
  `column`, `drop_column`, `relation` e `import_sql`, que vuelca un dump
  `CREATE TABLE` (de texto o de un `.sql` del workspace, en modo `merge` o
  `replace`) resolviendo las FK por nombre. El índice se inyecta acotado en el
  system prompt (40 tablas, 8 columnas por tabla), así una sesión nueva sabe cómo
  está armada la base sin leer archivos. `read` es `allow` y el resto `ask`; se
  apaga con `dbSchema.enabled: false`.
- **Ajustes → Base de datos, con canvas**: el esquema se ve como tarjetas
  arrastrables sobre una grilla, con las relaciones dibujadas como curvas SVG de
  la columna que lleva la FK a la columna destino. El arrastre anda con el dedo
  (pointer events), mueve en coordenadas del mundo (respeta el zoom) y guarda al
  soltar (`PUT /api/db-schema/layout`); suma `auto layout` que agrupa por prefijo
  sin solapar, y zoom con botones, *ajustar* y `Ctrl/Cmd` + rueda. Las medidas del
  layout viven en el core y viajan en el `GET`, así lo que calcula el server y lo
  que se ve coinciden. `schema.json` usa el formato del diseñador visual
  (`tables[].{id,name,x,y,columns}`, `fk` en la columna): se puede abrir ahí.

- **Artefactos multiarchivo**: un mensaje con bloques `html` + `css` (y `js`) suma
  el botón **`página`** en la barra del primer bloque. El visor los abre como una
  sola página con **una pestaña por archivo** (index.html / styles.css / app.js),
  la vista previa con el CSS aplicado, y `copiar`/`descargar` sobre el archivo
  elegido (`public/artifactBundle.js`). El CSS va saneado aparte y el JS no se
  ejecuta: queda como archivo para leer.
- **El informe de una tarea se lee como una noticia**: en la vista Tareas el
  informe de la corrida va en serif con titular centrado sobre filete doble,
  secciones en versalitas y capitular en la entrada (marcada solo en el primer
  párrafo que es prosa, así no cae sobre la ficha de datos). Al hacer click en una
  corrida se abre además en una **ventana de lectura** ancha (`#run-modal`, hasta
  1180 px) con la ficha de esa corrida; se cierra con la ✕, con clic afuera o con
  Escape.
- **Diff lado a lado en el modal de git**: el diff de un archivo se ve en dos
  columnas con el número de línea de cada lado (un `-` y su `+` enfrentados, raya
  cuando la línea no tiene pareja), con pestañas **lado a lado** / **unificado**.
  Las dos vistas se dibujan al abrir, así que alternar es instantáneo, y en ≤820 px
  arranca unificado porque dos columnas no se leen (`public/diffView.js`).
- **Un solo visor con pestañas**: el visor de archivos usa las mismas dos pestañas
  del visor de artefactos (`código` / `vista previa`) en vez del botón que
  alternaba, así los dos modales se ven y se manejan igual (`role="tab"`,
  `aria-selected` y teclado). El de artefactos suma **`editar`** cuando el
  artefacto es un archivo del workspace (`openViewer({ file })`), que delega en el
  editor del visor de archivos: un solo camino de guardado.
- **Preview en vivo al editar**: al guardar en el visor, la vista previa abierta se
  refresca sin cerrarlo — el HTML se reabre con un id de vista previa nuevo y
  markdown/imagen se redibujan (`tamnora:file-saved`).
- **Las suites ya no llenan `%TEMP%`**: `pnpm test` corre con `tmpdir()` apuntado a  una carpeta por corrida (`harness/scripts/test.mjs`) y la borra al terminar, en
  cualquier caso. El 2026-12-13 había **2.779 carpetas `tamnora-*` con 3,8 GB** de
  restos de `mkdtemp` que nadie limpiaba. `TAMNORA_KEEP_TEMP=1` conserva la carpeta
  e imprime su ruta, y al arrancar se podan las corridas y los perfiles de
  navegador de más de 6 horas (una corrida muerta de golpe no alcanza a limpiar).
- **Preview de HTML del workspace sin dev server**: el visor de archivos ya no
  arranca un sitio estático en procs para mirar un `index.html`.
  `POST /api/files/preview-inline` abre un id de vista previa en memoria y el
  propio server sirve el archivo bajo `GET /api/preview/:id/*`, así las rutas
  relativas (`./css/app.css`, `img/x.png`) resuelven solas y una carpeta sirve su
  `index.html` (`lib/previewFiles.js`; el id vence a los 30 minutos). El HTML del
  proyecto queda en un **origen opaco**: el iframe lleva
  `sandbox="allow-scripts allow-forms"` y la respuesta
  `Content-Security-Policy: sandbox` sin `allow-same-origin`, así no puede leer
  cookies ni el almacenamiento de la consola ni abierto en una pestaña. Sigue
  funcionando con `processes.enabled = false`.
- **Archivos de más de 200 KB en el explorador**: `GET /api/files/content` ya no
  responde `413`: sirve los **primeros 200 KB** con `truncated: true` y el tamaño
  real, así un log o un bundle se puede mirar. La consola avisa que es una vista
  parcial y deshabilita editar/guardar (guardar escribiría solo el fragmento).
- **El router acepta un `*` final** (`params.rest`): es lo que permite servir
  assets con subcarpetas sin declarar un segmento por nivel.
- **`/reiniciar-pc` y `/apagar-pc`**: reinician o apagan la máquina desde la
  consola, con confirmación previa (diálogo de peligro) y solo en la conexión
  local (`POST /api/power`). En Windows va con `shutdown /s|/r /t 5`: los 5
  segundos dejan salir la respuesta y se pueden cancelar con `shutdown /a`.
- **`/inicio-automatico`**: consulta `GET /api/autostart` y ofrece **instalar** o
  **quitar** el arranque automático del server según el estado, siempre
  confirmando (`POST /api/autostart`, solo loopback). Corre el mismo
  `tamnora autostart install|remove` del CLI, con la casa de este server.
- **`/full-autonomo si|no`**: full autónomo por sesión
  (`GET/POST /api/sessions/:id/autonomy`). Esa sesión aprueba los permisos sola y
  los formularios de `ask_user` se responden con `full autónomo: decidí vos` en
  vez de esperar a un humano. Sin argumento informa el estado actual.
- **Lectura de proyectos vecinos** (seudo-tool `read_outer`): `read`/`list`/
  `glob`/`grep` pueden leer fuera del workspace si el path cae en la carpeta que
  lo contiene (sus vecinos), pidiendo permiso como cualquier otra tool (default
  `ask`, editable en Ajustes). `write`/`edit` siguen confinados.

- **Buscar, ajustar el ancho y permalinks de línea en el visor de código**: dentro
  del visor, `Ctrl/Cmd+F` abre un buscador con contador `n/m` (Enter y
  Shift+Enter navegan, Esc cierra solo el buscador), `ajustar` envuelve las líneas
  y esconde el gutter, y el click en un número de línea deja el permalink `#L12`
  (abrir el archivo con ese hash va a la línea). Los dos visores comparten
  `public/codeView.js`. Tests: `test/codeView.test.js`.

- **El visor se prueba en teléfono**: 360 y 390 px, con el visor de archivos
  (código y HTML con pestañas) y el de artefactos: la página no desborda, el modal
  entra, cada botón visible mide al menos 28 px y el buscador queda usable
  (`test/viewerMobile.test.js`).

### Seguridad

- **El saneado de artefactos parsea el DOM en vez de mirar el texto con regex**
  (`public/sanitize.js`): `DOMParser` + recorrido del árbol con allowlist saca
  `script`/`iframe`/`object`/`embed`/`base`/`form`/`foreignObject`, todo `on*`,
  los nombres de atributo con caracteres de control y las URLs ejecutables. Un
  `<style>`/`<title>` cuyo texto esconde markup se va entero. El regex queda como
  fallback donde no hay DOM, y una pre-limpieza textual corre antes del parseo
  (Chrome reporta una violación de CSP al ver un `on*=` inerte en un documento de
  `DOMParser`). Nuevo `test/artifactsSanitize.test.js` con un corpus de 21
  payloads mXSS: cada uno se ejecuta en un iframe sin sandbox y se inspecciona el
  árbol re-parseado. El corpus encontró dos agujeros reales: el markup escondido
  como texto en `<style>` y el `onload` en la **raíz** del `<svg>`.

### Corregido

- **El tema y los colores se perdían bajo carga**: cada cambio de apariencia
  mandaba el objeto `appearance` completo en un `PUT /api/settings` propio, sin
  serializar, así que con dos pedidos en vuelo el que se aplicaba último podía ser
  el estado viejo y el cambio de tema desaparecía sin aviso. Ahora
  `persistAppearance` encola el guardado: manda uno por vez y, si hubo más cambios
  mientras viajaba, manda el último estado; un fallo de red se reintenta una vez.
  Era la causa de fondo del test intermitente de apariencia: el arreglo anterior
  ya esperaba la condición, pero su predicado no miraba `theme`, que es justo lo
  último que cambia. Verificado con 12 corridas del test en paralelo.
- **Los mensajes de estado de los paneles no se veían**: `setStatus` recibía el
  nodo y lo pasaba por el helper de selectores, que no acepta un nodo, así que
  devolvía `null` y salía sin escribir — no aparecía ningún aviso de "guardado" ni
  de error (por ejemplo al arrastrar una tabla en el canvas). Ahora acepta el nodo
  o el selector.

- **El test de apariencia ya no es intermitente**: `test/customBackground.test.js`
  verificaba en `app.json` con una espera fija de 300 ms después de cada click, así
  que con la suite completa el último `PUT /api/settings` llegaba tarde y fallaba
  la aserción de los presets. Ahora espera la condición leyendo
  `GET /api/settings` hasta que el guardado se ve (60 × 100 ms).

## [0.30.0] - 2026-12-12

### Agregado

- **Tareas programadas con historial de corridas**: cada corrida guarda su
  informe en la tabla `schedule_runs` (`report` en markdown, tokens, rondas y
  duración, con retención de las últimas 30), así el resultado de la tarea ya no
  depende de que su sesión exista ni aparezca en el sidebar. Se leen con
  `GET /api/schedules/:id/runs` y `GET /api/schedules/runs/:runId`, y la sesión
  de cada corrida es **efímera** (contexto limpio: antes una sola sesión
  acumulaba y se reenviaba entera todos los días).
- **Vista Tareas propia** en el menú `⋮`: lista de tareas a la izquierda y, a la
  derecha, el informe en markdown de la corrida elegida con el historial de
  corridas al costado (`correr`, `pausar`, `editar`, `borrar`). Ya no vive dentro
  de Configuración: Ajustes queda con 12 secciones.
- **La corrida siguiente recibe el informe de la anterior** (recortado a 6000
  caracteres) para no repetir lo mismo y comparar el corte.
- **`POST /api/schedules/:id/run` responde 202** con el `runId` en cuanto
  arranca, y la consola sigue la corrida hasta que termina para refrescar el
  informe sola. Las tareas `shell`, que son sincrónicas, responden `200`.

### Cambiado

- **Las tareas programadas salen de Ajustes** a su propia vista; `settingsNav`
  pierde la sección y la búsqueda de ajustes ya no las lista.
- Un turno de tarea programada ahora corre en una sesión efímera nueva por
  corrida (marcada `meta.ephemeral`), salvo que la tarea declare `sessionId`.

### Corregido

- **Una tarea ya no corre dos veces a la vez**: con la sesión efímera cada
  corrida abría la suya y el freno de `runs.start` dejó de separarlas, así que dos
  clics en «correr» (o el tick coincidiendo con un run manual) lanzaban dos turnos
  en paralelo sobre el mismo workspace. El planificador lleva las corridas en
  vuelo y la API responde `409`.
- **Las corridas podadas ya no dejan basura**: al recortar el historial se borran
  también las sesiones efímeras de esas corridas, y `DELETE /api/schedules/:id`
  arrastra las suyas. Antes cada corrida dejaba una sesión con sus mensajes para
  siempre, fuera del sidebar pero en la base.
- **Tareas `shell` con informe**: su corrida ya no queda con el informe vacío y
  la consola no dice «corriendo…» cuando la tarea ya terminó.
- **El historial importado de las tareas viejas respeta la retención** (guardaba
  cientos de corridas que el listado nunca podía mostrar) y **`GET
  /api/schedules` resuelve `runCount`/`lastRunAt` en una sola consulta** en vez de
  dos por tarea.
- Pausar una tarea ya no escribe `last_run`: reprogramar no es una corrida.
- Las corridas se ordenan con `rowid` como desempate, así dos corridas en el
  mismo milisegundo no se mezclan ni se poda una al azar.

## [0.29.9] - 2026-12-12

### Agregado

- **Visor de artefactos en la consola**: todo bloque de código suma un botón
  `ampliar` (y cada artefacto `svg`/`html` un `ver`) que lo abre en un modal con
  pestañas **código** (números de línea + resaltado) y **vista previa** (iframe
  sandbox o imagen del SVG), ancho por dispositivo, `copiar`, `descargar`,
  `abrir` en pestaña y **maximizar** a pantalla completa. Reusa el mismo saneado
  de los artefactos y suelta el iframe al cerrar.
- **Aviso de instrucciones grandes**: `inspectInstructions` mide `AGENTS.md` (y
  todo `config.instructions`) en bytes y tokens, con umbrales configurables
  (`instructionsWarn`). Avisa en `tamnora doctor`, en `run`/`repl`, en el log del
  server, en `/api/health` y con un toast único en la consola. No recorta nada.
- **Consola de shell en un panel a la izquierda**: `! comando` ya no ensucia el
  chat; abre un panel con historial, cwd, `copiar` y **agregar al chat**, que
  guarda la salida como nota de contexto con `POST /api/sessions/:id/note` sin
  correr el modelo.
- **Procesos con su proyecto**: la pestaña **procs** muestra el nombre del
  proyecto (último segmento del `cwd`) de cada proceso y separa las acciones en
  su propia fila para que el comando y el estado se lean completos.
- **Dos temas con presets y colores propios**: Ajustes → **Apariencia** ahora
  tiene solo **Claro** y **Oscuro**. Cada uno elige su **preset** (Papel o
  GitHub; Oliva o Mocha) y guarda hasta tres colores editables: **fondo**,
  **texto** y **acento**. Sin colores propios se ve el preset exacto; al cambiar
  uno, `deriveCustomVars` reconstruye el resto de la paleta (superficies con su
  alpha y salto de luminosidad, secundarios, tintes, sintaxis rotada con el
  acento) y `ensureContrasts` corrige solo la luminosidad para no bajar de los
  pisos WCAG (texto 7:1, UI 4.5:1, sintaxis 3:1). Los estados (ok/error/aviso/
  info) conservan su tono. Todo queda en `app.json` y sigue entre dispositivos;
  las cachés viejas (`theme: 'mocha'`, `bgLight`/`bgDark`) se migran solas.
- **La card "VOS" tiene fondo**: el mensaje del usuario usa el tinte suave del
  acento (`--mine-soft`) con esquinas redondeadas, además del borde izquierdo,
  así se distingue de los mensajes del agente incluso con un acento propio.
- **Iconos por tipo de archivo en estructura**: el árbol del explorador muestra
  un glifo distinto para código, documentos, configuración, datos/sqlite,
  imágenes, comprimidos, lockfiles, audio/video y PDF, con el color del tema.
  **HTML** usa `< >` en rojo, **JS/JSX/TS/TSX** llaves en ámbar y
  **CSS/SCSS/SASS/LESS** `#` en verde; el resto del código va en azul y la
  configuración en gris. Carpetas, `.env`/dotfiles y nombres sin extensión
  también tienen el suyo.
- **`/static-server`**: un formulario elige el runtime (NodeJS incluido, Python,
  Python 3 o PHP), la carpeta del proyecto (raíz o una subcarpeta, con
  sugerencias) y el puerto (8000 y, si está ocupado, 8080; editable). Arranca el
  servidor, lo deja en **procs** con su URL y puede abrirlo en la vista previa.
- **`/instrucciones` y `/evaluar-agents`**: el comando que crea/actualiza
  `AGENTS.md` pasa a llamarse `/instrucciones` (`/init` sigue como alias) y ahora
  pide un archivo corto con punteros a `docs/` y reglas por path. El nuevo
  `/evaluar-agents` mide `AGENTS.md` (bytes, tokens y % de la ventana del modelo),
  muestra las secciones más pesadas y avisa cuánto se pierde si el runtime corta en
  64 KiB; después el modelo arma el plan de corte y **no escribe hasta el OK**
  (`aplicar` lo ejecuta). La medición sale de `auditInstructions` (core, puro) por
  `GET /api/instructions` y el informe lo dibuja `public/agentsReport.js`.

### Seguridad

- **Abrir un artefacto fuera ya no hereda el origen de la consola**: `abrir`
  envuelve el `svg`/`html` en un documento sin scripts con `<iframe sandbox>`
  (o `<img>` para el SVG). Antes el HTML saneado se abría como documento `blob:`
  con el origen de la consola, así que una evasión del saneado por regex habría
  quedado fuera del sandbox.

### Arreglado

- **La tarjeta vacía de procs tenía el texto pegado a los bordes**: `#procs-list`
  no tenía padding lateral y el estado vacío heredaba el de la fila común. Ahora
  la lista deja 12 px a los costados y la tarjeta usa su propio padding.
- **Maximizar el visor ya no deja botones fuera de la pantalla**: el modal a
  pantalla completa usaba `100vw`/`100dvh` y la consola aplica `zoom` al `<html>`
  (escala de la apariencia), así que se renderizaba más grande que la ventana y
  los botones de la derecha (cerrar, eliminar, maximizar) quedaban afuera. Ahora
  se ancla con `inset: 0` (el viewport ya escalado) y la tarjeta mide `100%`.
  Lo cubre `test/fileModal.test.js` con zoom 100 % y 125 %.

### Documentacion

- **`AGENTS.md` partido en un indice corto + `docs/`**: el archivo bajo de
  **103 KB (1.456 líneas, ~26k tokens) a 11,7 KB (201 líneas, ~3k tokens)** — un
  **88,6 % menos** de contexto en cada turno (de 2,4 % a ~0,3 % de la ventana). El
  contenido **no se recorto**: se movió entero a trece documentos por tema en
  `docs/` (`servidor`, `server-endpoints`, `consola-cliente`, `herramientas`,
  `mcp`, `voz`, `canales`, `procs-y-preview`, `subagentes`, `proveedores`,
  `extensiones`, `cli`, `operacion`), que **no se inyectan en el prompt** y se leen
  cuando la tarea toca ese tema. `docs/agente-por-objetivo.md` se amplió con el
  contrato operativo (JSON del objetivo, `stopReason`, los tres frenos del loop).
  En `AGENTS.md` quedan los comandos, la estructura, el mapa de la documentacion,
  los modos de agente, los permisos y el piso de seguridad de `bash`, la memoria,
  las convenciones, el entorno y git.
- **`test/docsSync.test.js` vigila `AGENTS.md` y `docs/`**: antes solo miraba
  `AGENTS.md`, asi que mover la tabla de endpoints habria dejado las rutas
  `GET /api/*` sin control. Ahora recorre tambien `docs/**/*.md` y falla ante
  cualquier deriva en cualquiera de los dos.

## [0.29.8] - 2026-12-08

### Cambios

- refactor(consola): el comando pasa a llamarse /server-reload
- fix(server): reiniciar ya no abre una pestaña nueva en el navegador
- fix(telegram): restaurar los emojis de los botones que perdio el refactor
- fix(telegram): la etiqueta del proyecto va al inicio y al final del mensaje
- fix(consola): tocar el input abria el modal en movil
- feat(consola): menu @ de subagentes, subagente con los permisos del padre y turno unico en Telegram

## [0.29.7] - 2026-12-07

### Cambios

- feat: menciones @subagente, /autoskill, autostart status y tamnora uninstall

## [0.29.6] - 2026-12-07

### Cambios

- feat(db): `tamnora db` para ver, compactar y podar la base de la casa
- docs: auditoria del sitio contra el codigo (v0.29.5)
- feat(objetivo): el objetivo verificable corre en Telegram, scheduler y REPL

## [0.29.5] - 2026-12-07

### Arreglos

- **Telegram no guardaba el mensaje del usuario**: el turno persistía con
  `slice(messages.length)`, y el último elemento de esa lista es justamente el
  mensaje del usuario. Las sesiones quedaban con la respuesta y los resultados
  de tools, pero sin la pregunta (medido en una base real: 19 assistant, 26
  tool, 0 user), y el turno siguiente no veía lo que se había pedido.

### Cambios

- **Origen del mensaje** (`messages.channel`): `console` | `telegram` | `cli` |
  `scheduler`. La consola muestra un chip cuando el mensaje no se escribió ahí.
  El historial anterior queda en `NULL` y sin chip: deducirlo de los vínculos
  `telegram:*` sería mentir, porque el chat cambia de sesión.

## [0.29.4] - 2026-12-07

### Cambios

- chore: carpetas capturas/ y para_uso_temporal/ con el contenido ignorado
- feat(telegram): el cierre del turno dice en que proyecto corrio
- fix(consola): un permiso resuelto desde Telegram deja de decir "requiere aprobación"
- feat(consola+telegram): footer compacto en movil y responder continua la sesion del aviso
- perf(sesiones): historial paginado, tope al tool-result e indices
- perf(consola): gzip, ETag/304 y sin re-descargar el transcript

## [0.29.3] - 2026-12-07

### Cambios

- feat(cli): el flag para abrir la consola se llama `tamnora server --web` (antes
  `--open`, sin alias). El hijo detached es quien hace `listen()`, asi que el
  flag viaja en sus argumentos: sin eso `--web` no llegaba al que abre el
  navegador. `tamnora server --help` y la ayuda general ya lo muestran asi

### Arreglos

- fix(sitio): se quita el **formulario de contacto**. No enviaba nada: validaba
  los campos y mostraba "Mensaje enviado" con un `setTimeout`, asi que los
  reportes se perdian. La pagina queda con las tarjetas informativas y el enlace
  a los issues del repositorio
- fix(sitio): la documentacion vuelve a coincidir con el codigo — el modo
  **Autónomo** (existia en el pill y en `modes.js` pero no estaba documentado),
  el opt-in de **hooks y plugins** (decia que bastaba un `.mjs` en la carpeta;
  solo se carga lo declarado en `hooks[]`/`plugins[]` o por proyecto), `--mode`
  (existe en el REPL, no en `run`), las **21 tools** locales, las **13 secciones**
  de ajustes (faltaban Subagentes y Apariencia), `tamnora config` en la lista de
  subcomandos y la version minima de Node
- fix(sitio): «Once proveedores» pasa a **catorce** (openrouter + 11 presets + el
  adaptador generico + ollama), y la nota de *Lo que viene* deja de decir que
  nada esta implementado: el agente por objetivo ya esta disponible

## [0.29.2] - 2026-11-27

### Cambios

- feat(consola): **vista resumen** (`⋮` → resumen) con los agregados reales de la
  casa: sesiones y proyectos, turnos por día (un turno = un mensaje del usuario,
  no una ronda del modelo), tokens, tools más usadas, sesiones recientes y el
  desglose por carpeta. El gráfico alterna **turnos / tokens** (series diarias,
  con cero en los días sin actividad) y el dato sale de `GET /api/summary?days=`
- feat(sitio): la home **muestra el producto** — sección *Verlo trabajar* con los
  frames reales de la TUI (pedido → lectura → **permiso** → aprobación), la
  captura de la consola web y el **QR real** del bridge. Los frames los dibuja el
  renderer del producto (`cli/src/tui/layout.js`) y el QR `qrTerminal`, no son un
  mockup: los regenera un script cuando cambia la TUI
- feat(sitio): **tabla comparativa honesta** (dónde corren las tools, permisos por
  tool, 0 dependencias, 14 proveedores, acceso remoto privado, historial local,
  objetivo verificable) más una nota con lo que el proyecto **no** tiene
- feat(sitio): el hero pasa a una promesa concreta —*Dejá que la IA haga el
  trabajo*— con subtítulo de 3 líneas, **un solo CTA** y el "primer minuto" en la
  tarjeta de instalación. El titular entra en **2 líneas** en móvil (46 px) y en
  escritorio (techo de 85 px: con más, "haga el trabajo." se partía en dos)
- feat(sitio): `og:title`/`og:description` para que el enlace compartido muestre
  el titular nuevo en vez del viejo

### Arreglos

- fix(consola): el aviso de **puerto liberado / puerto ocupado** en la pestaña
  *procs* se escribía en el span del `cwd`, al lado de los botones: pisaba la ruta
  del proyecto y un mensaje largo se cortaba ("puerto 8000 liberado …"). Ahora es
  una **alerta** con estilo propio (verde al liberar, rojo al fallar) **arriba de
  las cards**, se limpia al cambiar de proyecto y el `cwd` queda siempre visible

## [0.29.1] - 2026-11-27

### Arreglos

- fix(test): el test de la UI del objetivo (`objectiveUi.test.js`) era
  **intermitente** y llegó a frenar un `npm publish`: esperaba tiempos fijos
  (600 + 400 ms) a que la consola booteara. Ahora espera **condiciones** con tope:
  que `loadModes()` haya cargado los modos y, como esa carga termina en paralelo
  y puede volver a fijar el `<select>` con el valor de `settings`, el cambio a
  Autónomo se reintenta hasta que el chip aparece. Un fallo real ahora se explica
  solo: el mensaje dice si se agotó la espera y en qué modo quedó el `<select>`.
  Verificado con 6 corridas en paralelo (6 Chromes y 6 servers a la vez) y con una
  mutación a propósito en `renderModePill`, que el test sigue detectando.

## [0.29.0] - 2026-11-26


### Cambios

- feat(objetivo): **agente por objetivo** — un loop externo del harness corre el
  turno, **verifica** contra criterios ejecutables (`run` o `url`) y, si fallan,
  le pasa el informe al intento siguiente: no es el modelo el que decide si
  cumplió. `runObjective` no toca `runAgent` y `stopReason` suma
  `objective_met`/`gave_up`
- feat(consola): modo **Autónomo**, chip del objetivo en el composer, diálogo de
  criterios (comando/URL) y tarjeta con ✓/✗ por criterio; la verificación queda
  guardada como mensaje (`name: 'objective'`) y se reconstruye al recargar, sin
  entrar al contexto del modelo
- feat(objetivo): **frenos del loop** — `maxAttempts`, presupuesto del objetivo
  (`maxTokens`/`maxDurationMs`) y no-progreso por huella (criterios que fallan +
  detalle + archivos tocados). El motivo del corte viaja en el `done`
- feat(objetivo): **cierre honesto y escalado** — `needsHuman` ofrece la decisión
  como botones (sin pausar el run) y el cierre dice `objetivo sin cumplir` con el
  motivo en vez de "terminado"
- feat(objetivo): **checkpoints por intento** (`attempt` dentro de cada entrada
  del manifiesto; la clave sigue siendo el id del mensaje, así `rewind` no cambia)
- feat(cli): `tamnora run --goal/--criteria/--url` (repetibles); sale 0 solo si
  el objetivo se cumplió, con `--attempts`/`--max-tokens`/`--max-minutes`
- feat(sitio): `servidor.html` y la home reorientadas a `tamnora server` y
  `tamnora bridge`; el dashboard suma la vista **Server** (bridge, túneles y
  control del server) y las cifras se verificaron contra el código (21 tools
  locales, 14 proveedores, 13 secciones de ajustes)

### Arreglos

- fix(objetivo): el contador `attempts` devolvía `maxAttempts + 1` al rendirse y
  1 al abortar antes del primer intento
- fix(objetivo): el verificador preguntaba aunque la política fuera `deny` (quedaba
  colgado) y un fallo que no cambia por reintentar viaja con `retryable: false`
- fix(objetivo): `continuable` daba `true` con el objetivo ya cumplido
- fix(objetivo): un objetivo inválido por `PUT /api/sessions` es `400` en vez de
  guardarse como `null` (un typo borraba el objetivo bueno)
- fix(consola): el botón *guardar* del diálogo del objetivo tenía dos handlers y el
  primero cerraba el diálogo antes de validar, así que guardar vacío cancelaba en
  silencio
- fix(cli): la ayuda de `tamnora server` y `tamnora bridge` coincide con el código
  (`bridge --stop` hace `--https=443 off` puntual, no `serve reset`) y documenta
  `--tunnel`, `--verbose`, `--force`, `--no-tunnel` y `-f`

### Eliminado

- temporales y basura del árbol de trabajo (`.tmp*`, `.playwright-mcp/` y capturas
  sueltas): ya estaban ignorados por git

## [0.28.0] - 2026-11-26

### Cambios

- feat(preview): **varios dev servers expuestos a la vez** — cada puerto local usa
  un puerto HTTPS propio del pool (`preview.tailscalePorts`, default
  `[8443, 10000]`; el 443 sigue siendo del bridge). `POST /api/preview/tunnel`
  es idempotente por puerto y responde `409` si no queda hueco; `GET
  /api/preview` devuelve `tunnels` y `DELETE ...?port=` cierra uno solo
- feat(preview): **abrir** y Enter traducen un loopback a túnel cuando la consola
  corre en otro dispositivo (`127.0.0.1` en la tablet apunta a la tablet): antes
  cargaba la URL tal cual y el iframe quedaba en blanco sin aviso. Al restaurar,
  una URL de loopback guardada ya no se recarga sola: se pide tocar *túnel*
- feat(preview): los túneles se guardan en `<casa>/previews.json` y se
  **reconcilian** con `tailscale serve status --json` al arrancar
- feat(procs): **estado por proceso** con color y texto — `iniciando` (amarillo
  pulsante), `puerto abierto` (verde), `detenido` (gris) y `error` (rojo), con
  refresco automático mientras arranca
- feat(procs): **`/procs-init`** (y el botón *configurar*) editan
  `.tamnora/procs.json` desde un formulario validado, con detección de los dev
  servers del proyecto en los `package.json` (puerto por framework y gestor
  según el lockfile)
- feat(procs): **logs en un modal** completo, con refresco, *seguir la salida* y
  botones de preview/detener (la caja de 150 px del panel no dejaba leer nada)
- feat(procs): `DELETE /api/procs/:id` y **`quitar`** por fila +
  **`limpiar`** para todas: las filas muertas ya no se acumulan hasta reiniciar
- feat(consola): chips de túneles activos sobre la vista previa (con `×`), botón
  **↗** para abrirla en una pestaña nueva y aviso *"puerto N liberado"* al detener

### Arreglos

- fix(procs): **detener libera el puerto declarado** — un dev server con watcher
  (`npm start` → nodemon/`tsx watch`) lanza el hijo real con `detached`, así que
  matar el árbol no lo alcanzaba y el puerto seguía tomado. La respuesta trae
  `port`/`freed` y `close()` no toca puertos ajenos
- fix(procs): no se arranca dos veces lo mismo (mismo puerto o comando+args+carpeta
  idénticos) y el `409` distingue si el puerto lo ocupa un proceso del panel o algo
  ajeno; el dev server ya no muere con un `Port already in use` mudo
- fix(procs): al detener, el `exit null` posterior ya no marca el proceso como
  `error` (el estado queda en `detenido`)
- fix(preview): antes de publicar se prueba el puerto de verdad
  (`probeLocalPort`): si el dev server escucha en `::1` o en la LAN, se explica
  qué hacer en vez de devolver un 502 recién al navegar
- fix(consola): **modales mal distribuidos** — la confirmación mandaba el ancho
  desde la tarjeta y el `<dialog>` seguía en 760 px, dejando un hueco muerto de
  340 px; el formulario de procs pasa a 900 px con columnas rebalanceadas y en
  pantallas chicas el modal ocupa el ancho disponible con las acciones apiladas
- fix(telegram): el turno **inyecta el resumen de compactación** de la sesión.
  `composeAgentMessages` se llamaba sin `sessionRecord`, así que Telegram
  ignoraba el resumen de `/compact` y releía el historial completo

### Eliminado

- **`/goal`**: el objetivo de sesión era una nota adhesiva que viajaba en cada
  turno, no se veía en ningún lado, no se podía borrar desde la consola y solo la
  mitad de los canales la inyectaba. El norte del trabajo lo cubren `AGENTS.md`,
  la memoria del proyecto y el alcance estricto

## [0.27.2] - 2026-11-13

### Cambios

- feat(consola): **artefactos en el chat** — un bloque de código `svg` o `html`
  en la respuesta se renderiza en el mensaje, sin escribir un archivo ni
  levantar un servidor: el SVG se ve como imagen y el HTML en un iframe
  sandbox. El código original queda a mano ("ver código") y hay un botón
  **abrir** en pestaña nueva
- feat(consola): las **URLs son clickeables** — las que escribe el agente (o el
  usuario) se vuelven enlaces y abren en una pestaña nueva, también cuando
  están dentro de un span de código (`\`http://127.0.0.1:8000/x\``)
- feat(consola): la imagen de `screenshot` / `generate_image` se ve **fuera** de
  la tarjeta de la tool (que arrancaba colapsada: la imagen quedaba escondida)
- feat(prompt): el agente sabe que puede renderizar un `svg`/`html` en el chat y
  que las URLs literales se abren con un click
- feat(autonomia): el agente puede **conseguir sus propias herramientas** —
  busca un MCP en el registro oficial (`search_mcp`), instala uno propio
  (`install_mcp`), crea un plugin con tools propias (`install_plugin`), una
  skill (`install_skill`), un subagente (`install_agent`) o un hook
  (`install_hook`). El system prompt ahora **anuncia** esa capacidad (y la
  lista de tools locales sale del core en vez de estar hardcodeada), asi que el
  modelo deja de declararse bloqueado por una tool que no tiene
- feat(mcp): `install_mcp` **verifica la conexión** al registrar (devuelve
  cuántas tools quedaron o el error real del arranque) y **absolutiza** las
  rutas locales de `command`/`args` contra la carpeta de la sesión
- feat(mcp): **alcance por proyecto** para los servidores guardados (`scope`
  `global` | `project` + `cwd`): los de proyecto solo se conectan en las
  sesiones de esa carpeta, y los globales se comparten
- feat(skills): `install_skill` acepta `scope: "project"` (queda en
  `<cwd>/.tamnora/skills/`) y `install_agent` registra subagentes del proyecto
- feat(plugins): **recarga en caliente** de plugins y hooks, por proyecto
  (`POST /api/plugins/reload`, `POST /api/hooks/reload`), sin reiniciar el
  server; el opt-in por proyecto queda guardado en la base
- feat(permisos): la política por tool vive tambien en la base y **pisa** la de
  `tamnora.json`; se edita en Ajustes → Agente → *permisos por herramienta* y
  acepta **comodines en el nombre de la tool** (`"mcp__*": "ask"`)
- feat(cli): `run`, `repl` y `tui` ven los MCP guardados en la base (no solo
  `tamnora.json`), cargan las skills y tienen las tools de administración
- feat(prompt): la lista de tools locales del preamble sale de `TOOL_NAMES` (ya
  no queda desactualizada) y, antes de cortar por no-progreso, el agente recibe
  una ronda extra con una pista
- fix(server): al cerrar, se **espera a que terminen los runs** antes de cerrar
  la base (evita el `database is not open` de un run que seguía vivo)
- fix(mcp): `reloadMcp` cerraba mal el registro y dejaba el proceso MCP vivo

## [0.27.1] - 2026-11-11

### Cambios

- feat(consola): imágenes y capturas del workspace **inline en el chat** — el
  modelo las referencia con `![...](ruta.png)` o citando el archivo
  (`` `captura.png` ``) y la consola las dibuja, servidas por
  `GET /api/files/raw` (con fallback a texto si no existen). La tool
  `screenshot` acepta `name` para guardar la captura además en el workspace con
  ese nombre
- feat(consola): **administración de archivos** en el panel *estructura*:
  crear archivos/carpetas, editar con guardar, renombrar, eliminar y subir/bajar
  (`GET/POST/PUT/DELETE /api/files*`), confinado al workspace y protegiendo
  `.git`/`.tamnora`
- feat(consola): eliminar exige **escribir la palabra «eliminar»** para
  habilitar el botón (`showConfirm` con `confirmPhrase`)
- fix(consola): el visor de archivos ya no rechaza las imágenes
  ("demasiado grande"): las renderiza contenidas y sin scrollbars; los SVG se
  ven como imagen, quedan **editables** y salen con CSP propia (inertes)

## [0.27.0] - 2026-11-11

### Cambios

- feat(server): abrir el navegador es opt-in — `tamnora server --open`; el
  comando ya no abre la consola solo (se quita `--no-open`)
- feat(visualizaciones): imágenes inline en el markdown (`![alt](url)`, solo de
  orígenes permitidos), tool `show_chart` (gráficos de barras/líneas/torta como
  SVG en el chat) y tool `generate_image` (genera con el mismo modelo del chat
  si tiene salida de imagen; si no, `app.json` → `imageGen` y default por
  proveedor). La consola las muestra inline y Telegram manda la imagen como foto
- feat(capacidades): capacidades por modelo (visión, imagen, video, voz,
  escucha, tools, razonamiento) híbridas entre lo que reporta el proveedor y una
  heurística por familia de id: chips en el picker de modelos, tooltip en el
  pill y búsqueda por capacidad. La voz se sintetiza con el proveedor cuando el
  modelo habla (`lib/ttsEngine.js`, con fallback a Edge); nuevos ajustes de
  generación de imágenes (`GET/PUT /api/imagegen/settings`) y de modelo TTS
  (`tts.model`)
- feat(consola): picker de modelos con vistas `todos | gratis | seleccionados`
  más las acciones `marcar todo`/`vaciar`; el modal de proveedores
  autocompleta el base URL desde el preset conocido
- feat(mcp): la búsqueda del registro oficial muestra autor, versión, repo,
  transporte y chip `oficial` por resultado
- fix(proveedores): el campo `modelos` (lista manual) ahora **suma** al catálogo
  del API en vez de reemplazarlo, así el picker muestra todos los modelos del
  proveedor (antes solo los de la lista)
- fix(skills): la importación desde GitHub resuelve el `SKILL.md` en la raíz, en
  la única skill del repo (p. ej. `cloudflare/security-audit-skill`) o en la
  carpeta homónima al repo; con varias skills y sin coincidencia, el error lista
  los slugs para instalar con `owner/repo/<slug>`
- fix(imagen): `apiRoot` normaliza el `baseUrl` cuando se pega la URL completa
  del endpoint como base (evita el 404 de
  `.../chat/completions/images/generations`); aplica a providers, imagen, TTS y
  transcripción. Los errores del proveedor muestran la URL intentada
- fix(mcp): la búsqueda ya no repite el mismo servidor por cada versión
  publicada en el registro (se queda con la vigente, `isLatest`)

## [0.26.1] - 2026-11-04

### Cambios

- chore: iconos nuevos, logo en el sitio y docs al dia

## [0.26.0] - 2026-11-04

### Cambios

- refactor: retirar el eval del proyecto
- refactor: retirar el asesor y la evaluacion desde el server
- refactor(temas): dejar 4 temas y 2 tipografias
- refactor: quitar la autodeteccion de procesos de desarrollo
- refactor: unificar registros markdown y carga de extensiones
- refactor: quitar alias y compatibilidad que ya no compra nada
- refactor: retirar el tunel publico (tunnelmole)

## [0.25.1] - 2026-11-04

### Cambios

- feat: esfuerzo de razonamiento y subagentes en archivos

## [0.25.0] - 2026-11-01

### Cambios

- chore: logo oscuro ajustado
- feat(server): comandos /serverreload y /bridgereload
- feat(temas): Arena, Hielo, Mocha y Ebano, y boton de tema en el login
- feat(consola): pie mas claro: controles a la derecha y statusbar con jerarquia
- fix(landing): el login se rompia al faltar el boton de tema
- feat: ajustar estilos de logo y eliminar elementos innecesarios en la landing
- feat: seguridad, ajustes, temas y accesibilidad de la consola
- feat: iconos y logos nuevos de la consola
- fix(test): el parser de ciclos de la consola entiende templates anidados

## [0.24.2] - 2026-10-30

### Cambios

- feat(consola): el input del chat crece hacia arriba al escribir
- feat: botón para volver al chat desde las demás páginas

## [0.24.1] - 2026-10-28

### Cambios

- fix(consola): deja de repintar el selector de modelos en cada cambio de pestaña

## [0.24.0] - 2026-10-28

### Cambios

- feat(modelos): catalogo completo de OpenRouter con busqueda y seleccion de modelos

## [0.23.1] - 2026-10-28

### Cambios

- fix(spawn): evita el warning DEP0190 y hace puntual el stop del bridge

## [0.23.0] - 2026-10-28

### Cambios

- feat(ajustes): expone maxOutputTokens y promptCaching en la pestana Limites
- feat(consola): el logo acompana el esquema del tema, y el browser puede emular color y correr un pre-script
- refactor(consola): extrae las tarjetas de chat.js a cards.js
- test(consola): valida el grafo de modulos y la carga real en navegador headless
- feat: canary de servicios vivos en pnpm y en cron de GitHub
- feat(doctor): --voz prueba el servicio de voz y distingue voz rota de servicio caido
- fix(voz): reintenta un fallo de conexion de la sintesis, sin reintentar rechazos
- fix(test): el arranque de procs espera la condicion, no un tiempo fijo
- refactor(consola): extrae el formato puro de chat.js a chatFormat.js, con tests
- refactor(telegram): parte el canal en api, text, permissions, media, projects, run y commands
- fix(voz): EDGE_VERSION acompana al endpoint nuevo y agrega un canary de servicios vivos
- chore: quita document.md desactualizado (decia 0.11.3) y normaliza los fin de linea
- fix: node:sqlite necesita Node >= 22.13 y el warning experimental se filtra en los bins
- refactor(consola): unifica la navegacion en el menu mas y devuelve el foco al cerrarlo

## [0.22.0] - 2026-10-22

### Cambios

- docs: AGENTS.md al dia con la auditoria, los modulos de la consola y el preview opt-in
- refactor(test): parte server.test.js en archivos por dominio
- refactor(consola): parte app.js en modulos y pule la UX
- fix: cierra los hallazgos de seguridad de la auditoria y agrega regresiones

## [0.21.2] - 2026-10-20

### Cambios

- fix: cierra los P0 de la auditoria y pule la compactacion

## [0.21.1] - 2026-10-16

### Cambios

- feat(config): export/import de la configuracion de la casa

## [0.21.0] - 2026-10-14

### Cambios

- feat(consola): modulo de apariencia con temas, tipografia y tamano

## [0.20.1] - 2026-10-14

### Cambiado

- **Resumen de compactación con formato**: `/compact` y la auto-compactación ahora
  producen **markdown con secciones fijas** (`Estado`, `Decisiones`, `Archivos y
  cambios`, `Hallazgos`, `Pendientes`) y la tarjeta lo **renderiza** (títulos y
  bullets con estilo, sin `#`/`**` crudos).

### Corregido

- **Consola**: al ejecutar un comando (`/…`) el input se **limpia de inmediato**,
  sin quedar escrito mientras el comando tarda (p. ej. `compactar`).

## [0.20.0] - 2026-10-14

### Agregado

- **Modo Voz** (`voice`): como Plan (solo lectura) pero con `write`/`edit`
  **limitados a `.md` y `.json`**. La restricción por extensión se aplica en el
  motor de tools (`writeExtensions`), aunque el permiso del usuario sea `allow`, y
  se propaga a la consola, Telegram, subagentes, scheduler y la CLI/TUI.
- **Manos libres** en la consola: loop conversacional
  (escuchar → enviar → esperar la voz → volver a escuchar), con corte por silencio,
  lectura forzada de la respuesta final y **auto-activación en modo Voz**.
- **Asesor de un solo mensaje** (estilo Jarvis): el resumen breve y la
  alerta/consejo viajan en un mismo texto, con **una** tarjeta y **una** locución.
- **Tipo de agente por sesión**: cada sesión guarda su proveedor/modelo/modo y la
  consola aplica y persiste ese tipo al abrirla.

### Corregido

- **Razonamiento y tokens con MiniMax/DeepSeek**: el pensamiento en línea
  (`<think>`) y `reasoning_content` se separan del texto, y el streaming pide
  `usage` (`stream_options`/`include_usage`) para que la consola muestre tokens y
  contexto.
- **Compactar** ya no pierde el historial previo al resumen.

## [0.19.0] - 2026-10-12

### Cambios

- fix(consola): permiso y URL de preview legibles en movil
- feat(voz): velocidad y tono como rangos numericos

## [0.18.0] - 2026-10-12

### Agregado

- **UI interactiva**: el agente pide un **formulario** (`ask_user`), ofrece
  **botones** (`offer_choices`) o muestra un **checklist** (`show_plan`); la
  consola los renderiza (el formulario pausa el turno, los botones se mandan como
  mensaje, el checklist tiene estado) y los reconstruye al recargar la sesión.
- **MCP con carga diferida**: cuando hay muchas tools, se expone un índice y un
  router `mcp_call` en vez de inyectar todos los esquemas (`mcpMode` `auto` /
  `eager` / `lazy`; `mcpPinned` fija tools o servidores). Ajustes → MCP muestra
  modo, fijas y conteo en contexto.
- **Catálogo y búsqueda de MCP y skills**: catálogo curado en "sugeridos" (se
  agregan deshabilitados) y búsqueda en el registro oficial de MCP y en GitHub. El
  agente suma `search_mcp` / `install_mcp` y `search_skills` / `install_skill`.
- **Preview remoto**: la pestaña preview publica el dev server por Tailscale
  (`tailscale serve --https=8443`) para verlo desde otro dispositivo.

### Cambiado

- **Voz (Edge)**: la síntesis usa el host nuevo
  (`api.msedgeservices.com/.../websocket/v1`) con el token como
  `Ocp-Apim-Subscription-Key`; el host viejo respondía 403.
- **Asesor**: la tarjeta cambia de color y etiqueta según el tipo
  (código / explicación / consejo / resumen).

### Seguridad

- **Tools MCP por permisos**: ahora pasan por el mismo control que las locales
  (default `ask`); antes se ejecutaban sin consultar. Se habilita por tool con
  `permissions: { "mcp__...": "allow" }`.
- **Endurecimiento de `bash`**: piso de seguridad que **deniega** los comandos
  catastróficos aunque la política sea `allow` o `--yes` (`rm -rf /`/`~`, fork
  bomb, `mkfs`, `dd of=/dev/`, formatear/borrar una unidad) y marca como `ask` los
  irreversibles (`git push --force`, `git reset --hard`, `git clean -f`).
- **Scrub de entorno**: `bash` y los `git` locales ya no heredan las variables con
  nombre de credencial (`*_API_KEY`, `*_TOKEN`, `*PASSWORD`, ...).

## [0.17.0] - 2026-10-11

### Cambios

- docs: procesos de desarrollo e interrumpir el turno
- feat: procesos por proyecto, /port y /portkill, e interrumpir el turno

## [0.16.1] - 2026-10-10

### Cambios

- fix(consola): boton continuar con estilo propio en vez de chip

## [0.16.0] - 2026-10-10

### Cambios

- docs: memoria, tareas, hooks, plugins y asesor
- feat(server): asesor y voz con resumen breve de lo hecho

## [0.15.0] - 2026-10-10

### Agregado

- **Fase 4 del roadmap del server (plataforma)**:
  - **Hooks locales**: módulos `.mjs` en `.tamnora/hooks/*.mjs` (o `hooks[]` en
    `tamnora.json`) que observan el ciclo de vida (`run.start/end`,
    `tool.before/after`, `session.compacting/compacted`, `advice`). Aislados de
    errores, con datos redactados, opt-in.
  - **Plugins**: módulos `.mjs` en `.tamnora/plugins/*.mjs` (o `plugins[]`) que
    agregan **tools propias** al agente (`plugin__<plugin>__<tool>`), sujetas a
    permisos (default `ask`).
  - **Asesor con proveedor/modelo propios**: `app.json -> advisor`
    `provider`/`model`; si están vacíos usa los activos.

## [0.14.0] - 2026-10-10

### Agregado

- **Fase 3 del roadmap del server (automatización y seguridad)**:
  - **Tareas programadas**: `every N m|h`, `hourly`, `daily HH:MM` y un subconjunto
    de cron. El scheduler corre un tick cada 30 s y dispara tareas `agent` (turno
    headless que reusa el historial y avisa por los canales) o `shell` (con la
    allowlist de procesos). CRUD en `/api/schedules` y pestaña **Tareas**.
  - **Deshacer (checkpoints/rewind)**: se guarda la versión previa de los archivos
    que `write`/`edit` tocan y `POST /api/sessions/:id/rewind` restaura los
    archivos y borra el turno del historial. Acción **deshacer cambios** en el menú
    de cada mensaje del asistente.

### Cambios

- Consola: el botón de tema muestra el icono del tema al que se va a cambiar
  (en claro, luna; en oscuro, sol). Igual en la landing.
- Consola: el fondo del chat pasa a un color sólido; la imagen queda solo en la
  landing.
- Consola: los botones de los paneles (p. ej. cerrar/refrescar) ya no se recortan
  al angostar: las pestañas se comprimen y hacen scroll.

## [0.13.1] - 2026-10-10

### Arreglado

- El test de permisos ya no es flaky: verifica que el `askId` resuelto no
  reaparezca (antes asumía que no quedaba ninguno pendiente, lo que fallaba por
  carrera cuando el agente ya pedía el siguiente permiso).

## [0.13.0] - 2026-10-10

### Agregado

- **Fase 2 del roadmap del server (memoria y reglas)**:
  - **Memoria durable por proyecto** (`.tamnora/memory/`): `MEMORY.md` como índice
    y un archivo por tema. La maneja el agente con la tool `memory`
    (`read | write | search | list`; `write` = `ask`) y se inyecta un resumen en el
    system prompt de cada corrida. Nueva pestaña **Memoria** en la consola y
    `GET/PUT/DELETE /api/memory`.
  - **Reglas por path** (`rules: ['.tamnora/rules/*.md']`): archivos `.md` con
    frontmatter `paths:` (globs). Las estáticas entran al system prompt; las
    contextuales se inyectan en runtime cuando una tool toca un archivo que
    matchea, de forma efímera (no ensucian el historial).

## [0.12.0] - 2026-10-10

### Agregado

- **Fase 1 del roadmap del server (contexto y costo)**:
  - **Skills on-demand**: se inyecta un índice (`name` + `when`) y el modelo carga
    el cuerpo con la tool `skill({ name })`. Config `skills.mode: lazy|eager`
    (lazy por defecto). Ahorra tokens en cada turno.
  - **`max_tokens` por ronda** (`maxOutputTokens`; 0 = default del proveedor), en
    providers, `/api/settings` y CLI.
  - **Prompt caching opt-in** (`promptCaching`): `cache_control` para Anthropic
    (OpenRouter/Anthropic) y `prompt_cache_key` para OpenAI.
  - **Auto-compactación** (`compact: { enabled, threshold: 0.75, keepLast: 8 }`):
    resume lo viejo y lo reemplaza por `meta.summary` + `meta.summaryCursor` sin
    borrar el historial. Evento `compacted`.
  - **Seam de ciclo de vida** en `runAgent` (`run.start/end`, `tool.before/after`),
    base para checkpoints y hooks.

### Arreglado

- `trimContext` ya no descarta el objetivo/resumen de la sesión al recortar
  (protege los mensajes system iniciales).
- `effectiveStrictScope` no se exponía en `ctx`, lo que rompía `GET /api/settings`.

## [0.11.3] - 2026-10-09

### Cambios

- feat(consola): sidebar, estructura y vista previa de codigo
- docs(website): iconos y logo en la landing (favicon + header/footer)

## [0.11.2] - 2026-10-09

### Arreglado

- **CI en Node 22**: el backoff de `withRetry` usaba un timer `unref`, que dejaba
  que el event loop se vaciara y `node:test` cancelara los tests de
  `resilience.test.js` ("Promise resolution is still pending..."). Se quito el
  `unref`: ahora el reintento mantiene el loop vivo y la suite pasa en Node 22.

## [0.11.1] - 2026-10-09

### Arreglado

- **Consola en movil**: el input del chat ahora es un campo visible en su propia
  linea (antes flotaba sin fondo y casi no se notaba); las cards de MCP/Skills
  (y tambien proveedores y procesos) llevan las acciones a su propia fila y la
  descripcion se recorta a dos lineas en vez de apretarse contra los botones.

## [0.11.0] - 2026-10-09

### Quitado

- **Tuneles publicos retirados**: `tamnora bridge` ahora soporta unicamente
  **tailscale**. Se elimino el relay propio (`relay/index.php`, el deploy FTPS
  `scripts/deploy-relay.mjs` y el transporte `relayClient.js` de la consola) y el
  proveedor `tunnelmole` dejo de ofrecerse para el acceso remoto (se conserva solo
  para el feature de `preview`). Un `app.json` con `tunnel.provider` en
  `tunnelmole`/`relay` se migra a `tailscale` al leerlo.

## [0.10.0] - 2026-10-09

### Agregado

- **Acceso remoto con Tailscale**: nuevo proveedor `tailscale` para `tamnora
  bridge` (default). Levanta `tailscale serve` y publica HTTPS dentro del tailnet
  reenviando a loopback, asi que la velocidad es casi local, no hay exposicion
  publica y la consola + tools funcionan como en local (una sola base, sin sync).
  `tunnelState()` ignora este proveedor para que los guards locales sigan
  confiando; `bridge --start/--stop/--status` y el QR lo soportan.

### Obsoleto

- Los tuneles publicos `tunnelmole` y `relay` quedan como **legacy** (`bridge`
  avisa al usarlos) y **se retiran en la proxima version**. Hasta entonces siguen
  funcionales; el relay (`harness.tamnora.com`) continua online. `tunnelmole` se
  conserva solo para el feature de `preview`.

## [0.9.6] - 2026-10-08

### Cambios

- fix(consola): borde inferior y padding inferior en la barra de pestañas
- feat(consola): iconos/logo (favicon, PWA, topbar) y composer estilo codex
- docs(website): voz, asesor y actualizacion con un click

## [0.9.5] - 2026-10-08

### Agregado

- **Actualizacion desde la consola**: `GET /api/update` consulta el registro npm
  y un banner ofrece **actualizar con un click**; `POST /api/update` (solo
  loopback) apaga el server, instala la version nueva con un script detached y lo
  vuelve a levantar. Un click en la version del topbar fuerza el chequeo.
  `tamnora update` detiene el server antes de instalar (Windows bloquea los
  archivos), detecta drift entre instalaciones y lo reinicia; `tamnora doctor`
  avisa si hay una version nueva.
- **Asesor**: una capa de comentario sobre el run activo que interpreta lo que
  hizo el agente y, si aporta algo, alerta un problema real de codigo, explica un
  proceso o da un consejo. No lee la respuesta del agente. Tarjeta en el chat,
  evento `advice` y voz opcional. Ajustes en la pestana **Asesor** (`app.json` ->
  `advisor`).
- **Voz: leer la respuesta final**: `tts.announce.answer` lee la respuesta del
  agente limpiando bloques de codigo, tablas y marcas de markdown.

### Corregido

- El asesor y la respuesta final ya no se descartan de la cola de audio cuando
  quedan detras de una narracion larga (`maxAgeMs: 0`).

## [0.9.4] - 2026-10-07

### Cambios

- feat: navegador headless (screenshot/console_errors) y permisos de Telegram

## [0.9.3] - 2026-10-07

### Cambios

- feat(telegram): audio solo cuando el usuario lo pide
- feat: diff lado a lado en TUI, proveedores Anthropic/Gemini y mejoras de consola

## [0.9.2] - 2026-10-07

### Cambios

- feat: perfil del usuario, dictado de voz y Telegram por proyecto

## [0.9.1] - 2026-10-07

### Cambios

- fix(consola): no borrar el progreso del agente y permiso solo en el chat

## [0.9.0] - 2026-10-07

### Agregado

- **Voz (TTS)**: el agente **narra su progreso** con frases cortas armadas por
  plantillas sobre los eventos del run (nada de leer la respuesta) y las adjunta
  como `say`. La consola las reproduce y Telegram manda una **nota de voz** al
  cerrar el turno. El cliente (`core/src/tts/edge.js`) usa el **WebSocket global
  de Node** contra las voces de Edge Read Aloud: gratis, sin API key ni
  dependencias. Ajustes en la pestaña Voz (`app.json` -> `tts`).
- **Tool `speak`**: el agente puede pedir leer un texto en voz alta (por ejemplo,
  un resumen en audio cuando se lo pedís). La consola lo reproduce en la tarjeta
  del tool y Telegram lo manda como nota de voz.
- **`GET /api/state`, la verdad del servidor**: un snapshot chico con
  `running`/`awaiting` de cada sesion y los permisos pendientes, en un solo
  request y **sin mensajes**. Antes la consola necesitaba dos o tres round trips
  por ciclo, y sobre el tunel cada uno es caro y una oportunidad de fallar.
- **Reconciliador con la logica testeada** (`public/reconcile.js` +
  `test/reconcile.test.js`): `diffState` es puro y decide enganchar, soltar,
  recargar y que permisos son nuevos o resueltos. Los SSE pasaron a ser **atajos
  de latencia**: si se caen se pierde inmediatez, no correctitud. Antes la misma
  decision estaba repartida en el canal global, un sweep y el handler de
  permisos, y se contradijian.
- **Cadencia adaptativa**: 5 s cuando hay un permiso esperando una decision tuya,
  10 s con un run activo, 25 s idle.
- **Banner de permisos** (`#perm-banner`): no descartable, en el composer, con
  `denegar` / `permitir una vez` / `autorizar todo`. Se puede decidir **desde
  cualquier pestana o sesion**, sin estar enganchado al run.
- **Los argumentos de un permiso se leen en una linea**: `summarizeArgs` (puro,
  en `reconcile.js`) muestra el comando de `bash`, la ruta y el tamano de `write`,
  o la url de `fetch_url`. Antes se volcaba el JSON crudo y al pedir permiso para
  escribir un archivo se veia medio archivo con los `\n` escapados.
- **Señales cuando la pestana esta en background**: `document.title` con `(⚠ n)`
  y favicon con punto rojo. Con iOS mandando la app a background son las unicas
  que quedan.
- **El server abre la consola en el navegador**: al quedar escuchando, `tamnora
  server` abre la URL en el navegador predeterminado (tambien cuando ya estaba
  corriendo). Se apaga con `--no-open`. New `core/src/open.js`; en Windows usa
  `rundll32` para no pasar la URL por un shell.
- **SSE resumible** (`server/public/runStream.js`): el watchdog de silencio (45 s;
  30 s para el canal global) detecta el stream colgado en el que
  `reader.read()` espera para siempre —tipico en un corte de tunel— y reconecta
  con backoff desde el ultimo cursor, sin repintar el pane.
- **Canal global de eventos** (`GET /api/events`): un SSE por pestana con
  `run_start`/`run_end`, permisos y un `snapshot`. Sirve para enterarse al
  instante de una tarea pedida desde otro dispositivo.
- **Varios clientes en la misma sesion**: al pedir una tarea mientras otro cliente
  tiene el turno, el mensaje va a la cola visible en vez de desaparecer; un
  cliente observador ahora dibuja el mensaje del usuario (se emitia antes de
  persistirse).

### Corregido

- **Aprobar un permiso ya no lo hace reaparecer en bucle**: `decide()` se
  tragaba el error del `POST` (`.catch(() => {})`). La UI se cerraba igual,
  borraba el permiso local y el siguiente snapshot lo volvia a traer porque el
  server seguia tenerlo pendiente: la tarjeta reaparecia una y otra vez sin
  decir por que. Ahora el fallo **se avisa y se revierte**, y un 404 se
  distingue como "ese permiso ya no aplicaba" en vez de dejarlo esperando.
- **Los permisos ya no se esconden**: eran estado invisible que solo existia
  dentro del stream SSE de su sesion. Con el celular sin ese stream (o con el
  tunel caido) la IA se quedaba esperando una decision que no aparecia en ningun
  lado, y recargar la pagina dejaba el run bloqueado para siempre. Ahora son
  estado de primera clase y se pueden resolver desde donde estes mirando.
- **Un permiso ya no desaparece al re-renderizar**: `renderPane` borra el pane
  entero y los permisos no son mensajes, asi que la tarjeta se ve y al primer
  re-render se perdia para siempre. Ahora se repintan.
- **Los fallos de red se ven**: cada camino era un `.catch(() => null)`, con lo
  que un fallo se veía **exactamente igual** que "no hay nada pendiente" (y por eso
  no se podia diagnosticar nada). Ahora hay backoff, `#sb-sync` con el motivo en
  el tooltip y avisos flotantes.
- **Un error de la consola ya no se disfraza de corte de red**: si el handler de
  un evento tiraba una excepcion, `streamSse` la propagaba como si fuera una
  caida del transporte y se reintentaba en bucle — el sintoma era un
  "reconectando..." perpetuo que no contaba nada. Ahora se propaga marcado como
  error del handler, no se reintenta y se avisa con el mensaje real.
- **`tamnora server --stop` podia quedar colgado**: `close()` nunca destruia los
  sockets SSE abiertos, asi que esperaba indefinidamente.
- **Cierre del server**: la base SQLite se cerraba antes de cortar las
  conexiones, y un run abortado terminaba escribiendo sobre una base cerrada.
- Se mano `attachRun` sin reconexion: un corte de tunel dejaba el turno en
  "pensando..." para siempre sin error que reintentar.

## [0.8.0] - 2026-10-06

### Documentacion

- **Revision de docs y sitio**: se audito cada afirmacion contra el codigo y se
  corrigieron varias inexactas (las API keys **no** se cifran —van en texto plano
  en SQLite—; `--max-steps` no tiene default `8`; "nada se sube a terceros" es
  falso si se elige un proveedor remoto). Se sumaron al sitio y a la guia las
  features de 0.7.1 (tablas markdown, saltos de scroll, agente autonomo y MCP
  con entorno confinado/redaccion). Actualiza `README.md`, `document.md`,
  `AGENTS.md`, `SECURITY.md`, `website/` y la landing.

## [0.7.1] - 2026-10-06

### Agregado

- **Tablas markdown**: la consola renderiza tablas con `|` (encabezado, alineación
  `:--`/`:-:`/`--:`, celdas con `inline` y escape de HTML y de `\|`).
- **Saltos de scroll**: botones flotantes para ir al inicio o al final de la
  conversación, visibles solo cuando hay scroll.

### Corregido

- **Vista previa maximizada**: cubre toda la pantalla. El `backdrop-filter` del
  panel creaba un *containing block* que dejaba el `position: fixed` encerrado en
  la barra; ahora el contenedor se mueve a `body` al maximizar y vuelve a su lugar
  al restaurar (también al cerrar el explorador).
- **Arranque de la consola**: `scrollNavFrame` se declaraba después de
  `initLayout()` y disparaba un `ReferenceError` (TDZ) al cargar.

### Cambiado

- **Indicador de actividad en el footer**: la animación de "pensando/trabajando"
  deja de quedar pegada en cada respuesta; ahora hay una sola en el footer
  (`#sb-activity`) para la sesión activa.
- **Acciones del mensaje**: *copiar / regenerar / editar / borrar desde acá* se
  agrupan en un menú de **tres puntos** (`⋮`) en vez de mostrarse siempre.

## [0.7.0] - 2026-10-05

### Seguridad

- **MCP sin filtracion de entorno**: los servidores stdio ya no heredan
  `process.env`; reciben un baseline minimo mas el `env` declarado (`env:VAR`
  soportado). `inheritEnv: true` es opt-in para servidores de confianza.
- **Redaccion de secretos**: los resultados MCP pasan por `redactSecrets` y
  `/api/mcp` devuelve el `env` enmascarado.

### Cambiado

- **Agente autonomo**: `runAgent` corre hasta `end_turn` (sin tope fijo de
  rondas). Frena por **no-progreso** (llamadas repetidas) o por presupuestos
  opcionales `maxTokens`/`maxDurationMs`, y cierra con un resumen
  (`wrappedUp`). La consola agrega el boton **Continuar**.
- **Ajustes de la consola**: Agente, Sesiones, MCP, Skills, Telegram y
  **Límites** pasan a **pestañas** con ancho acotado (ya no ocupan todo el
  ancho). El formulario MCP suma `inheritEnv` y `env` con `env:VAR`.
- **Consola**: el footer (modo · proveedor · modelo · estado) ahora es
  clickeable y abre el modal de ajustes; el input muestra un **menú de
  comandos `/`** al escribir la barra.

## [0.6.2] - 2026-10-05

### Cambios

- fix(telegram): proveedor de transcripcion dedicado y error claro en la voz

## [0.6.1] - 2026-10-05

### Cambios

- feat(consola): configura Telegram desde la consola y cierra el turno con resumen
- docs(website): actividad colapsable, runs durables, subagentes y Telegram

## [0.6.0] - 2026-10-04

### Cambios

- docs: actividad colapsable, runs durables, subagentes y canales
- feat(server): experiencia remota con actividad colapsable, runs durables, subagentes y canales

## [0.5.1] - 2026-10-02

### Cambios

- docs: como actualizar desde versiones viejas

## [0.5.0] - 2026-10-02

### Agregado

- Preview de **sitios estáticos**: si la carpeta del proyecto tiene un `index.html`
  (o `public/index.html`) y no hay comando de dev, `detectar` en la pestaña *procs*
  ofrece un chip "sitio estático (8080)" que lo sirve con un servidor local sin
  dependencias (`harness/scripts/static-server.mjs`). Desde *preview* se ve embebido
  y con *túnel* se abre la URL pública para verlo desde el celular.
- El **visor de archivos** agrega un botón "vista previa": para `.html`/`.svg` sirve
  el workspace con el servidor estático en un iframe (con sus CSS, JS e imágenes
  relativas) y para `.md` renderiza el markdown.
- La vista previa (pestaña *preview* y visor de archivos) suma selector de tamaño
  **móvil/tablet/laptop/pc/adaptable** y botón **maximizar** (con `Esc` para salir).
- Los botones para mostrar/ocultar los paneles laterales pasan a estar dentro de
  cada panel: *sesiones* tiene su botón de colapsar y, al ocultarse, aparece un
  tirador en el borde para volver a mostrarlo (igual para *archivos*).
- `/new` con una sesión activa abre otra sesión en la **misma carpeta**; el botón
  "+ nueva sesión" (y `/new` sin sesión) abre el selector de carpetas.
- **Carpeta predeterminada** configurable en Ajustes: el selector de carpetas abre
  ahí por defecto (fallback a la casa si la ruta ya no existe).
- El **pie del chat** muestra el uso de contexto del último turno (`contexto 12% ·
  53k/1.0M`) con una **barra de porcentaje** que cambia de color (verde/ámbar/rojo).

### Cambiado

- Las pestañas (chat, proveedores, ajustes) quedan **centradas** en la barra superior.
  `eval` y `runs` salen del topbar y quedan en el menú "más" (los tres puntitos, visible
  en desktop), para des-énfasis en la consola; el CLI y la API siguen igual. En mobile
  el menú "más" agrupa las cinco y muestra la pestaña activa.

### Corregido

- `normalizeModel` no leía `context_window`, el campo que usa DeepSeek para informar
  la ventana de contexto (y que sí trae `context_length` en otros proveedores). Sin
  esto, el footer nunca mostraba el porcentaje de contexto.
- "Gestionar proveedores" (Ajustes y paleta) abría una vista inexistente por usar
  `proveedores` en vez de `providers`; ahora entran al panel correcto y lo refrescan.

## [0.4.1] - 2026-10-02

### Corregido

- `tamnora update` fallaba en Windows con "No se pudo consultar npm": lanzaba
  `npm.cmd` con `spawnSync` sin `shell`, que da `EINVAL`. Ahora usa shell en Windows.

## [0.4.0] - 2026-10-02

### Agregado

- La consola muestra el modo activo (`Plan`/`Build`) como badge junto al nombre del
  agente en cada respuesta del chat; alternarlo con `Ctrl+.` ya no inserta un
  mensaje en el flujo. El modo queda guardado por respuesta.
- `fetch_url` convierte HTML a texto legible (título + cuerpo, sin scripts ni
  estilos), avisa cuando el sitio exige JavaScript o está detrás de Cloudflare y
  no vuelca cuerpos binarios; `raw` mantiene el comportamiento anterior.
- El system prompt del server y `AGENTS.md` listan `fetch_url` y las tools de git,
  para que el agente sepa que puede abrir URLs. `install_mcp` documenta el MCP de
  navegador (Playwright) para webs con JavaScript, con preset en
  `harness/tamnora.example.json`.

### Corregido

- La consola web muestra la versión real en el header (antes `v0.0.0` fijo): se lee
  de `/api/health` y el release actualiza el HTML.
- `tamnora update` reportaba siempre `0.0.0` por una ruta relativa mal calculada, así
  que nunca detectaba "ya estás al día"; ahora resuelve la versión subiendo hasta el
  `package.json` raíz y verifica la versión realmente instalada.

### Cambiado

- Website: se quitó el formulario de login (no tiene sentido en la web pública) y
  el header dejó de mostrar "Ingresar". En su lugar, el hero muestra una tarjeta de
  inicio rápido con los comandos de instalación. La consola demo ya no simula sesión.
- Documentación actualizada: README y las páginas del website reflejan las 12 tools
  locales (incl. `fetch_url` y las de Git), el listado completo de comandos, el MCP
  de navegador para webs con JavaScript/Cloudflare y `tamnora update`/`autostart`.

### Pendiente

- Confirmar el proveedor Xiaomi (`mimo-v2.6-flash`): respondio `429 Too Many
  Requests` (cuota/rate limit del endpoint), no del harness.
- Telegram: audio y voz (transcribir notas de voz y responder con audio).
- Plugins: cargador de plugins locales (fase 2 del apartado ajustes).

## [0.3.1] - 2026-10-02

### Agregado

- Consola (ajustes): campo `env` (lineas `KEY=valor`) en el modal de MCP, para
  cargar las variables de los servidores importados del registro.

## [0.3.0] - 2026-10-02

### Agregado

- Tool local `fetch_url` (http/https) para que el agente pueda leer docs, APIs y
  archivos remotos; bloquea hosts privados/loopback y tiene timeout y tope de
  tamano. Disponible en CLI/TUI/consola/Telegram y en modo plan.
- Importar **skills desde skills.sh**: `POST /api/skills/import` y la tool
  `install_skill` aceptan una URL de skills.sh o un id `owner/repo/skill`, bajan
  el `SKILL.md` (y archivos de apoyo) desde GitHub y lo instalan en la casa.
  (La API de skills.sh pide token OIDC de Vercel; resolvemos por GitHub.)
- Importar **servidores MCP**: `POST /api/mcp/import` y la tool `install_mcp`
  aceptan el nombre del registro oficial de MCP, un snippet JSON (bloque
  `mcpServers`) o una URL del registro. `mcpservers.org` esta detras de
  Cloudflare y no se puede leer desde el server; se puede pegar su JSON.
- Consola (ajustes): barras para importar skills y MCP, con estado y aviso de
  variables de entorno requeridas.

## [0.2.0] - 2026-10-02

### Agregado

- Consola: eliminar sesiones (menu por sesion) y proyectos (borra las sesiones
  de esa carpeta, nunca los archivos). `GET/DELETE /api/projects` y
  `deleteSessionsByCwd`/`listProjects` en el Store.
- Atajo `Ctrl+.` para alternar **Plan / Build** en la consola y la TUI (el modo
  `agent` pasa a mostrarse como "Build"); en la TUI tambien `/modo`.
- Apartado **ajustes** en la consola: alta/baja/edicion de **servidores MCP**
  (se combinan con `mcp[]` de tamnora.json y se recargan al guardar) y de
  **skills** (`<casa>/skills/<slug>/SKILL.md`), con habilitar/deshabilitar. Las
  skills habilitadas se inyectan al system prompt.
- Tools de agente para el chat: `list_mcp`, `install_mcp`, `remove_mcp`,
  `list_skills` e `install_skill` (contenido o URL). Instalar/eliminar piden
  aprobacion (permiso `ask`); en modo plan no se exponen.
- **Preview** de la app en desarrollo y **procs**: deteccion de comandos de dev
  (`package.json`, composer/artisan, PHP), arranque/parada de procesos con lista
  blanca (`processes.allow`) y su log. Preview local (`127.0.0.1:<puerto>`) o
  remoto con un **tunel** aparte (`POST /api/preview/tunnel`).
- **Telegram**: bot por long polling (`telegram.token`/`allowedChatIds` o
  `TAMNORA_TELEGRAM_TOKEN`) que mapea cada chat a una sesion y reenvia al agente
  con streaming; comandos `/new`, `/status`, `/model`, `/provider`, `/mode`,
  `/stop`, `/help`.
- `startTunnel`/`parseTunnelmoleUrls` movidos al core (los usa el server y el CLI).

### Arreglado

- La consola en Windows fuerza UTF-8 (`chcp 65001`) al arrancar, para que no se
  pierdan acentos ni la ñ. Nuevo `document.md` con la referencia completa.
- Los proveedores custom ya se resuelven bien en la CLI, la TUI y la evaluacion:
  antes `runTurn`/`judge`/`runDataset` no pasaban `customProviders`, el adapter
  caia al de OpenRouter e ignoraba el `baseUrl` (un provider propio terminaba
  pegandole a `openrouter.ai`).
- Los fallos de red al llamar a un proveedor muestran
  `No se pudo conectar con <host>...` en vez del crudo `fetch failed` (el error
  conserva el `code` para seguir siendo reintentable).

## [0.1.0] - 2026-10-01

### Agregado

- Casa global de Tamnora (`TAMNORA_HOME` / datos del sistema) con `app.json`,
  base SQLite global, logs y runtime.
- `tamnora server --init|--start|--reload|--stop|--status|--logs`: daemon en
  segundo plano que sobrevive al cierre de la consola.
- Login real (cookie firmada + CSRF + lockout) y `tamnora user` (scrypt).
- `tamnora bridge --start|--reload|--stop|--status`: tunel publico (tunnelmole)
  con QR para abrir la URL desde el celular.
- `tamnora doctor`, `tamnora update` y `tamnora autostart install|remove`.
- `scripts/release.mjs`: release con guard de credenciales, changelog, tag, push
  y `npm publish` (con `--dry-run`).
- Reintentos con backoff ante errores transitorios (429/5xx/red) y cancelacion
  real entre rondas/tools en el loop del agente (evento `retry`).
- Gestion de contexto: recorte de tool-results viejos y descarte de turnos
  antiguos cuando la sesion se acerca al limite del modelo (evento `trim`).
- Consola responsive: en movil la barra lateral es un drawer con backdrop, el
  topbar envuelve y la conversacion usa todo el ancho.
- Tools de Git (`git_status`, `git_diff`, `git_log`, `git_commit`) y diff
  coloreado en la consola para los cambios de `write`/`edit`.
- Acciones por mensaje en la consola: copiar, editar, regenerar y borrar desde
  ese punto (`POST /api/sessions/:id/truncate`).
- Ajustes del agente (modo, proveedor, modelo y auto) en un modal; el topbar
  queda con solo los botones de panel y tema.
- Busqueda global (sesiones y mensajes, `GET /api/search`) y command palette
  (`Ctrl/Cmd+K`) con comandos rapidos.
- MCP completo: recursos y prompts (tools sinteticas `list_/read_resource`,
  `list_/get_prompt`), reconexion de stdio y refresco por `tools/list_changed`.
- TUI: edicion con cursor (flechas/home/end/delete), scroll (pgup/pgdn),
  bracketed paste, contador de contexto, `--mode plan` y restauracion de la
  terminal ante salida/senal.
- CI multi-plataforma y analisis de la consola web del harness.

### Cambiado

- El chat SPA se separo a su propio repositorio (`tamnora-chat`).
- La raiz del repo pasa a ser el paquete publicable `@danieltmn/tamnora`.
- Puerto default `4517`; la base SQLite es global (migra la legacy por proyecto).
- La landing pasa de login cosmetico a autenticacion real.
