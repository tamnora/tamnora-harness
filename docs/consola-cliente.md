# Consola web (cliente)

> Movido de `AGENTS.md`. Modulos de `public/`, palette, comandos `/` y `!`, explorador de archivos, markdown, artefactos, temas y UX.

- El chat usa `POST` + `fetch` con `ReadableStream` (no `EventSource`). El cliente
  parsea frames `event:`/`data:`/`id:`.
- **Vistas**: el menú `⋮` cambia entre `chat`, `resumen`, `proveedores`, `tareas` y
  `ajustes` (`TAB_LABELS` en `public/chrome.js`; cada una es `#view-<tab>`). Un modo
  o vista nueva necesita además su botón `data-tab` en `index.html`: no aparece
  solo. **Tareas** tiene vista propia (no es un panel de ajustes): a la izquierda
  el árbol de tareas con sus corridas colgando en un acordeón (solo la elegida está
  desplegada; el caret la pliega) y, a la derecha, la tarea elegida con la corrida
  seleccionada —cuatro cajas: fecha, estado, duración y tokens— y su informe debajo
  (`refreshSchedules` + `watchScheduleRun`, que sondea la corrida en curso y
  refresca sola al terminar). El informe se lee como el informe de gestión que se
   armó para Luma: sans (`Segoe UI`) en todo el texto, titular y secciones (`h2`) en azul con un filete
   debajo, `h3`/`h4` en el mismo azul y sin versalitas, y una **columna de lectura
   de 660 px** —la caja de texto de una hoja A4 con márgenes de 16 mm, unos 70
   caracteres a los 16 px del modal—. En pantalla el azul sale de `--info` y el
   papel del tema (`--doc-ink`, `--doc-rule` y `--doc-on-ink` en `.tareas-md`); no
   hay capitular ni titular centrado. `renderReport` convierte en grilla
   etiqueta/valor (`dl.report-meta`, en sans) el párrafo de la ficha
   (`**Fecha:** … **Período:** …`) cuando son puros pares etiqueta/valor —si hay
   prosa u otra negrita queda como párrafo—. Las tablas llevan la cabecera en azul
   con el texto del papel, filetes en todas las celdas, filas alternadas y scroll
   propio; las citas van en caja (`blockquote`) y el código en línea con fondo y
   filete. Al hacer click en una corrida se elige y se lee en el panel; el botón de
   ampliar de la cabecera la abre en la **ventana de lectura** (`#run-modal`,
   `openRunReader`), que es un `dialog` de ~900 px (la columna más las tablas, con
   la cabecera separada por una línea) y no un `window.open`: la consola se
   autentica por cookie y el navegador bloquea las ventanas emergentes. Esa ventana
   lleva el botón **PDF** (`#run-modal-pdf`): `reportPdfHtml` arma el documento A4
   —el mismo HTML que se lee, con la ficha ya armada, y `REPORT_PDF_CSS` con el
   papel del informe: hoja blanca, azul marino `#0f2b46`, `@page` A4 de
   20/16/18/16 mm, `thead` repetido al cortar y filas que no se parten— y
   `exportRunReportPdf` lo manda a `POST /api/files/pdf`, que lo imprime con el
   Chrome headless y lo devuelve como `informe-<tarea>-<día>.pdf`. Panel, ventana y
   PDF comparten `renderReport`. Lo cubre `test/reportDesign.test.js`, que mide los
   estilos computados en el navegador y el documento del PDF.
- **Ajustes y accesos de la consola**: Ajustes guarda solo lo **del harness**
  (agente, sesiones, límites, perfil, voz, transcripción, Telegram, apariencia):
  usa una **navegación agrupada** (Trabajo · Contexto · Voz y canales · Interfaz)
  con **buscador** (Enter abre el primer resultado, Escape lo limpia) en vez de
  pestañas seguidas; en móvil son dos pantallas (lista → detalle, con *volver*).
  El mapa de secciones/grupos vive en `public/settingsNav.js` (puro, testeado por
  `test/settingsNav.test.js`, que lo cruza contra `index.html`) y lo comparten el
  panel y la **palette** (Ctrl+K lista las secciones de ajustes y salta directo).
  Los paneles conservan su `data-panel`, así `activateAjustesPanel` sigue
  sirviendo de API. Lo que es **del proyecto** (memoria, esquema de la base,
  skills, subagentes, MCP) no está en Ajustes: se abre desde el panel derecho,
  en la pestaña **config** (sub-secciones `memoria` · `skills` · `subagentes` ·
  `mcp`, `activateXpConfigPanel` / `refreshXpConfig` en `settings.js`) y en la
  pestaña **schema** (ver abajo). **Todo eso se pide con el `cwd` de la sesión**
  (`withCwd` en `settings.js`: `?cwd=` en memoria, skills, subagentes, MCP,
  plugins/hooks y el esquema), así el panel muestra el proyecto seleccionado y no
  el del server. El bloque modo/proveedor/modelo/auto se comparte
  (se muda de slot) entre la pestaña Agente y el modal. El footer `#statusbar` abre ese modal
  al hacer click, y el input del chat muestra un menú de comandos `/` al escribir
  `/` (flechas + Enter; los comandos sin argumento se ejecutan al elegir) y un menú
  de **subagentes** `@` al escribir `@` al principio del mensaje (solo los
  habilitados; filtra por id, nombre o descripción y lo elige con flechas + Enter).
  El
  indicador de "pensando/trabajando" vive en el footer (`#sb-activity`, solo la
  sesión activa), el medidor de contexto usa el **uso de la ultima ronda**
  (evento `usage`) y las acciones del mensaje (copiar/regenerar/editar/borrar) se
  agrupan en un menú `⋮`. La vista previa maximizada se mueve a `body` para
  cubrir toda la pantalla. El mensaje del usuario es una **card** con el tinte
  suave del acento (`background: var(--mine-soft)`, esquinas redondeadas) además
  del borde izquierdo, así se distingue de los mensajes del agente.
- **Base de datos (canvas del esquema)**: la pestaña **schema** del panel derecho
  (al lado de *git*) muestra el esquema del proyecto como **resumen**
  (`#dbschema-summary` con el motor, la ruta y el conteo, más
  `#dbschema-table-list`, una fila por tabla con su cantidad de columnas, y la
  lista de **Relaciones**) y el botón *ampliar*. El esquema es del **proyecto de
  la sesión**: `state.cwd` viaja como `cwd` en `GET /api/db-schema` y en
  `PUT /api/db-schema/layout` (la ruta lo resuelve con `resolveDirOr400`, como
  `/api/instructions` y `/api/procs`); la tarjeta del chat lo manda también. El
  **canvas con arrastre** (`#dbschema-canvas`) vive en `#dbschema-canvas-home`
  (oculto) y se **muda** al modal al ampliar; una
  tarjeta por tabla, posicionada con `left/top` del `schema.json`, y las
  relaciones como **curvas SVG** (`drawSchemaLinks`, del borde derecho de la
  columna con FK al borde izquierdo de la columna destino). El arrastre va por
  **pointer events** sobre la cabecera (`touch-action: none`, así funciona con el
  dedo), mueve en coordenadas del mundo (divide por el zoom) y **al soltar**
  guarda con `PUT /api/db-schema/layout`; el estado se ve en `#dbschema-save`.
  Las medidas del layout vienen del server (`LAYOUT` en el core), así el
  *auto-ordenar* (`{ auto: true }`) y el navegador coinciden: **una columna por
  nivel de dependencia** de las FK (la tabla que referencia queda a la izquierda
  de la referenciada, así las curvas van hacia adelante), apiladas con el alto de
  cada tarjeta y ordenadas por el barycenter de sus destinos. Sin relaciones cae a
  la grilla por grupos. `tableHeight` cuenta **dos filas** para la columna con FK:
  sin eso dos tarjetas de la misma columna se pisaban.
  **Árbol de columnas**: cada fila de la lista es la rama de una tabla y **al
  hacer click en el nombre la despliega** (`#dbschema-table-list`,
  `schemaExpanded` en `settings.js`): las columnas cuelgan de la fila con su tipo,
  marcas y FK (las mismas `schemaColumnRow` del canvas). Arrancan plegadas, el
  `li` toma `.open`, el botón lleva `aria-expanded` y el estado se recuerda entre
  redibujados (se limpia al cambiar de esquema). Desplegar no toca el canvas.
  **Selección de tablas**: cada fila de la lista trae un tilde y **lo tildado es
  lo único que se dibuja**, en el canvas y en el modal (`schemaPicked` es la
  única fuente de verdad: no hay modo aparte). La barra tiene *Seleccionar Todas*
  (`#dbschema-pick-all`) y *Quitar Selección* (`#dbschema-pick-none`), que tildan
  o destildan todo; tildar a mano redibuja al instante (`redrawSchema`). El
  contador dice "N de M seleccionadas". Sin nada tildado el canvas muestra
  *Ninguna tabla seleccionada*, y la lista de **Relaciones** se filtra a las dos
  puntas visibles. La lista del panel sigue entera y el estado es de UI: no se
  guarda en `schema.json`.
  La fila de una columna con FK va en **dos líneas** (nombre + tipo + marcas, y
  abajo `→ tabla.columna` a lo ancho): antes la FK era un ítem más de la fila y,
  como no encoge, se salía de la tarjeta y el nombre quedaba cortado (`asi…`).
  El toolbar trae la **leyenda** de marcas (PK / NN / UNIQUE / → FK) y el atajo
  del zoom, y con el puntero sobre una tarjeta se **resaltan sus relaciones** y se
  marcan las tablas conectadas (`focusSchemaTable` en `settings.js`).
  Zoom con botones, *ajustar* y `Ctrl/Cmd` + rueda (`style.zoom`, el mismo
  mecanismo que la escala de la apariencia). Un esquema importado sin pasar por
  el canvas tiene todo en (0,0): se ordena solo la primera vez que se abre.
  Lo cubre `test/dbSchemaCanvas.test.js` (arrastre real, persistencia, zoom,
  auto layout y sin desborde).
  El canvas se ve **en grande en un modal** (`#dbschema-modal`, boton
  *ampliar* del panel y tambien desde el chat): no hay dos canvas, los nodos
  (`#dbschema-summary`, `#dbschema-toolbar`, `#dbschema-canvas-wrap`) se **mudan**
  al `#dbschema-modal-body` al abrir y vuelven a su lugar (el panel y
  `#dbschema-canvas-home`) al cerrar (hay un solo juego de handlers y de
  posiciones). La lista de relaciones se queda en el panel: si entraba al modal,
  empujaba el canvas y se cortaba. *Ajustar* (`fitZoom`) encuadra **ancho y
  alto** del area visible (antes solo el ancho, y un esquema de 11 tablas abria
  con media vista fuera). Arrastra, hace zoom, guarda y **maximiza** a
  pantalla completa reusando la clase `preview-maximized` (anclada con `inset: 0`,
  no `100vw/100dvh`). Al cerrar se redibujan las curvas y se re-encuadra el zoom.
  **En el chat**, la tool `db_schema` deja una tarjeta (`.schema-card`,
  `addSchemaCard` en `public/cards.js`) con el motor, el conteo de
  tablas/columnas/relaciones, los nombres de las tablas y un boton *ver esquema*
  que abre el modal; se dibuja al llegar el `tool_result` (en vivo) y en el replay
  de la sesion, y si no hay esquema guardado no aparece. Lo cubre
  `test/dbSchemaModal.test.js` (modal, arrastre adentro, maximizar, vuelta al
  panel y la tarjeta del chat abriendo el modal).
- **Comandos `/` y `!`**: al ejecutar un comando el input se **limpia de una**
  (algunos tardan: `compactar`, `resumir`), asi no queda el texto escrito mientras
  corren. `/compact` deja una **tarjeta** (`contexto compactado`) con el resumen en
  **markdown con secciones fijas** (`## Estado`, `## Decisiones`, `## Archivos y
  cambios`, `## Hallazgos`, `## Pendientes`). La instruccion vive en
  `COMPACT_INSTRUCTION` (`core/src/agent/compact.js`) y la comparte la
  auto-compactacion. **`/db-structura`** (alias `/db-schema`) no toca el server:
  manda un prompt fijo (`DB_STRUCTURE_PROMPT` en `public/chat.js`) que le pide al
  agente armar/actualizar el esquema con la tool `db_schema` (leer lo que hay,
  importar el DDL si hay, revisar columnas y relaciones, no tocar el codigo de la
  app), igual que `/instrucciones`. Lo cubre `test/dbStructuraCommand.test.js`.
- **Entrada del chat**: si el agente esta trabajando, lo que se envia queda en
  una **cola** visible (`#chat-queue`) y se procesa solo al terminar el turno
  (`drainQueue`). Para cortarlo y mandar el mensaje **ya**, el boton de
  **interrumpir** (`#interrupt-btn`, ⚡; atajo Ctrl/Cmd+Enter) cancela el turno en
  curso y arranca el mensaje nuevo: el cliente espera a que el turno viejo se
  desenrolle (`whenIdle`) y manda `interrupt: true` en `POST /api/chat`, y el
  server (`ctx.runs.waitForIdle`) cancela el run y espera a que termine antes de
  aceptar el nuevo (sin esto chocaria con el 409). `! comando` ejecuta un shell
  directo (`POST /api/shell`) sin pasar por el modelo: abre la **consola** en un
  panel a la izquierda (historial, cwd, `copiar` y **agregar al chat**), asi el
  chat no se llena de salidas. “agregar al chat” guarda la salida como nota con
  `POST /api/sessions/:id/note` (mensaje `user`, sin correr el modelo);
  `/port <puerto>` dice si un puerto está activo y `/portkill <puerto>` mata el
  proceso que escucha en él.
  **Trabajos en segundo plano** (`public/jobs.js` + `jobsFormat.js`, ver
  `docs/coordinador.md`): sobre el composer sale una **barra** con un renglón por
  job activo (título, tiempo, agente y si escribe o solo lee), su botón
  **detener** y uno de **detener todos**. Se repinta desde `/api/state` (así se
  recupera si la tablet se durmió) y al instante con los eventos globales
  `job_start`/`job_end`; los jobs se filtran por la pestaña activa
  (`rerenderJobs` al cambiar de sesión). El texto puro (`jobElapsed`, `jobText`,
  `jobsReport`) se testea sin DOM en `test/jobsFormat.test.js`. `/jobs` lista
  activos, últimos terminados y topes, y `/jobs stop` los detiene a todos.
  `/static-server` abre un formulario (runtime,
  carpeta del proyecto y puerto) y sirve esa carpeta con Node, Python o PHP;
  sugiere 8000 y, si está ocupado, 8080, y deja el proceso en **procs**.
  `/instrucciones` (alias `/init`) le pide al modelo analizar el proyecto y
  crear/actualizar `AGENTS.md`, corto y con punteros a `docs/` y reglas por path.
  `/evaluar-agents` mide las instrucciones, muestra las secciones más pesadas y
  arma un plan de corte (no escribe hasta el OK; `aplicar` lo ejecuta).
  `/server-reload` reinicia el servidor (la consola espera y se recarga sola) y
  `/bridgereload` abre o reinicia el puente remoto de tailscale.
  `/reiniciar-pc` y `/apagar-pc` reinician o apagan la máquina: piden
  **confirmación** en un diálogo de peligro antes de llamar a `POST /api/power`
  (solo loopback; el sistema avisa que se puede cancelar con `shutdown /a`).
  `/inicio-automatico` consulta `GET /api/autostart` y, según el estado, ofrece
  **instalar** o **quitar** el arranque automático del server (siempre
  confirmando). `/full-autonomo si` (o `no`) pone la sesión en **full autónomo**:
  no pide permisos ni abre formularios, y sin argumento informa el estado.
- **Administración de archivos** (panel *estructura*): toolbar para **crear
  archivo/carpeta y subir**, menú `⋮` por carpeta (crear/subir adentro,
  renombrar, eliminar) y en el visor **editar/guardar, descargar, renombrar y
  eliminar**. Un archivo **binario** (xlsx, zip…: el server responde 415)
  igual **abre el visor** (`openBinaryPreview`), con el aviso en lugar del texto y
  el botón **descargar**, así no hay que buscarlo por fuera.
  El **PDF** sí se ve: `openPdfPreview` lo dibuja con **pdf.js**, no con el visor
  del navegador — **Chrome en Android no tiene visor de PDF** y un `<iframe>` con
  `application/pdf` quedaba en «este contenido está bloqueado» en la tablet y el
  móvil. pdf.js está **vendorizado** en `public/vendor/pdfjs/` (ver su `README.md`:
  no es dependencia de `package.json`, `script-src 'self'` y `worker-src 'self'` de
  la CSP ya lo permiten) y se importa en diferido la primera vez que se abre un
  PDF. Las páginas van a un `<canvas id="pdf-canvas">` dentro de
  `#file-pdf-stage` (62vh, mismo alto que la imagen y el markdown; entra también en
  el maximizado), al ancho del visor y con la densidad de la pantalla
  (`devicePixelRatio`, tope 2); la barra `.pdf-bar` trae **‹ página / total ›**
  (`#pdf-prev` / `#pdf-next`, deshabilitados en los extremos). Los bytes se bajan
  con `fetch` del mismo origen desde `GET /api/files/raw` (así viaja la cookie con
  el login activo) y se le pasan como `data`: nada de `?url=` con el worker.
  El documento se destruye al cerrar el modal o abrir otro archivo (`resetPdfStage`,
  con un `token` que invalida el dibujo en vuelo). No se copiaron `cmaps/` ni
  `standard_fonts/` (1,5 MB; las fuentes base-14 salen del sistema).
  Ahí no hay pestañas (no hay código que mirar) y no se ofrece imprimir ni exportar
  a PDF, porque el archivo ya es un PDF.
  Los botones del visor (las pestañas, ajustar, editar/guardar, imprimir, pdf,
  descargar, renombrar y eliminar) son **iconos** (`.btn.icon`, 30 px, glifo
  centrado): el texto quedó en el `title`/`aria-label`. `.file-actions .btn.icon`
  es una regla propia porque `.file-actions .btn` pesa igual que `.btn.icon` y va
  después: le pisaba el `padding: 0` y dejaba el SVG descentrado (lo cubre
  `test/fileModal.test.js`).
  Con **vista previa** (markdown, HTML, imagen) el visor suma **imprimir** y
  **pdf**. **Imprimir** arma el documento en un `<iframe class="print-frame">` fuera
  de la pantalla (`printFilePreview`) y llama a `print()`, porque un `window.open`
  lo bloquean el móvil y la PWA. **PDF** baja un archivo **A4** de verdad: la
  consola manda ese mismo documento imprimible a `POST /api/files/pdf` y el server
  lo imprime con el Chrome/Edge headless (`printPdfFromHtml`, `Page.printToPDF` con
  papel A4 en pulgadas y el margen del `@page` del documento), y el blob se
  descarga con el nombre del archivo abierto (`exportFilePreviewPdf`). El markdown
  se imprime desde el contenido guardado con el renderer de siempre (tablas con
  borde, hoja blanca, sin el tema oscuro), el HTML se pide por HTTP con la `base`
  de `/api/preview/:id/*` (corre en origen opaco, no se puede leer su documento) y
  la imagen se imprime desde `/api/files/raw`; el HTML que va al PDF lleva su
  `<base href>`, así que sus imágenes y assets siguen resolviéndose contra el
  server (se le pasa la cookie de la request para que anden con login activo). El
  marco lleva `Content-Security-Policy: script-src 'none'` meta: es del mismo
  origen que la consola y no tiene que correr el JS de la página previsualizada. Lo
  cubre `test/fileViewerPrintDownload.test.js`.
  Eliminar exige **escribir la palabra «eliminar»** para habilitar el
  botón (`showConfirm` con `confirmPhrase`; los nombres van con `showPrompt`).
  Cada archivo del árbol muestra un **icono por tipo** (`public/fileIcons.js`,
  puro y testeado): código, doc, config, datos/sqlite, imagen, comprimido, lock,
  media y pdf, con el color del tema. Los tres del día a día tienen glifo y color
  propios: **html** (`<>`, `--danger`), **js/jsx/ts/tsx** (llaves,
  `--warn`) y **css/scss/sass/less** (`#`, `--ok`, verde); el resto del código
  usa `--info` (azul), la configuración queda neutra (`--muted`) y las carpetas
  conservan el icono de carpeta.
  Las imágenes (incluido el svg, que además queda **editable** con su código a un
  click) se ven inline y contenidas (`GET /api/files/raw`), y los **PDF** también
  (inline, con su nombre en el `Content-Disposition`); el resto solo se baja
  (`download=1`). Eliminar carpetas es recursivo, y el server protege
  `.git`/`.tamnora` y la raíz. El modal **maximizado** se ancla con `inset: 0` y
  la tarjeta mide `100%`, **no** `100vw`/`100dvh`: la consola aplica `zoom` al
  `<html>` según la escala de la apariencia, y los `vw`/`vh` se renderizaban
  multiplicados por ese zoom (el modal quedaba más ancho que la ventana y los
  botones de la derecha se salían). Lo cubre `test/fileModal.test.js` con zoom
  100 % y 125 %.
  El HTML se previsualiza **sin dev server**: `POST /api/files/preview-inline`
  abre un id de vista previa y el archivo se sirve bajo `/api/preview/:id/*`, así
  sus rutas relativas (`./css/app.css`, `img/x.png`) resuelven solas y una carpeta
  sirve su `index.html`. El iframe lleva `sandbox="allow-scripts allow-forms"` y la
  respuesta `Content-Security-Policy: sandbox` (sin `allow-same-origin`): el HTML
  del proyecto corre en un **origen opaco** y no puede leer las cookies ni el
  almacenamiento de la consola, ni siquiera abierto en una pestaña. El id es
  aleatorio y vence a los 30 minutos.
  El visor usa **las mismas dos pestañas que el de artefactos** (`#file-tabs`,
  `.viewer-tab`): `código` y `vista previa`, con el mismo manejo de teclado
  (`role="tab"`, `aria-selected`); en el de archivos son **iconos** (`</>` / ojo,
  con el texto en el `title`). Antes era un botón que
  alternaba. Al **guardar** una edición, la vista previa abierta se refresca sin
  cerrar el modal: el HTML se reabre con un id nuevo, y markdown/imagen se
  redibujan (`document.dispatchEvent('tamnora:file-saved')` desde
  `saveFileEdit`).
  Buscar, ajustar y permalinks viven en `public/codeView.js` (uno por visor):
  `Ctrl/Cmd+F` abre el **buscador** dentro del modal (contador `n/m`, Enter y
  Shift+Enter navegan, la coincidencia se selecciona y se trae a la vista, y
  `Esc` cierra solo el buscador, no el visor); **ajustar** envuelve las líneas y
  esconde el gutter (ya no alinearía); el **click en un número de línea** deja el
  permalink `#L12` y, al abrir un archivo con ese hash, el visor va a la línea (el
  visor de artefactos no escribe el hash: apuntaría al visor equivocado). En móvil
  (360/390 px) el modal y su fila de acciones entran y cada botón mide ≥28 px
  (`test/viewerMobile.test.js`).
  El **modal de git** (`#git-modal`) tiene dos vistas del mismo diff: **lado a
  lado** y **unificado**. `public/diffView.js` parte el texto unificado en filas
  enfrentadas (un `-` y su `+` en la misma fila, raya cuando la línea no tiene
  pareja) y las dos se dibujan al abrir, así que alternar no vuelve a pedir el
  diff; en ≤820 px arranca unificado porque dos columnas no se leen
  (`defaultDiffView`).
  El **visor de artefactos** (`#viewer-modal`) gana `editar` cuando el artefacto
  corresponde a un archivo del workspace (`openViewer({ file })`): cierra el visor
  y abre el de archivos en modo edición, con un solo camino de guardado
  (`PUT /api/files/content`). Un artefacto del chat no muestra el botón.
  Un mensaje con **varios archivos** (`html` + `css`, y opcionalmente `js`) suma el
  botón `página`: `public/artifactBundle.js` los junta (`bundleFromBlocks`) y el
  visor abre una **pestaña por archivo** (`#viewer-files`) con la vista previa de
  la página (`bundlePreviewHtml`). El CSS se inyecta saneado y el JS **no** corre:
  queda como archivo para leer (el saneador ya dropea `script`), así el artefacto
  no gana capacidad de ejecutar código.
- **Markdown y scroll**: `public/markdown.js` renderiza **tablas** (`|`, con
  alineación y escape de celdas) e **imágenes inline** (`![alt](url)`: solo
  http(s), `data:image/...` y rutas propias `/api/screenshots/:name`,
  `capturas/<nombre>` (alias de la casa) y rutas relativas del workspace, que se
  sirven por `/api/files/raw` con el `cwd` de la sesión; todo lo demás queda como
  texto) además del resto del Markdown. Un **span de código que sea un archivo de
  imagen** (`captura-desktop.png`) se muestra como miniatura automática, con
  fallback a `<code>` si el archivo no existe (`enhanceImages`/`setMarkdown`, con
  `mdImageOpts(cwd)` en los callers);
  los paneles de chat muestran **saltos de scroll** flotantes (`#scroll-nav`,
  `scheduleScrollNav` con `requestAnimationFrame`) cuando hay contenido para
  desplazar. **El scroll sigue al final sólo si la persona está al final**
  (`trackScrollFollow`/`scrollMessages` en `public/chat.js`): el `scroll` de los
  paneles (en captura, `app.js`) anota si quedó pegada abajo, y mientras esté
  arriba leyendo los mensajes que llegan **no le mueven la vista** — antes cada
  token la devolvía al final. Al volver al final (o con el botón *ir al final*,
  su propio mensaje o la respuesta de un comando: `scrollMessages(pane, {
  force: true })`) se reengancha. Al abrir una sesión se mide con el panel ya
  visible (`showPane`), así una sesión vieja que arranca arriba no se arrastra.
  Lo mide `test/consolePanes.test.js`.
- **Fecha y hora de cada mensaje**: la fila de la etiqueta (`.msg-label`) lleva el
  sello `.msg-time` a la derecha —`31/12 15:29`, en 24 h y con dos dígitos— con la
  fecha completa (año y segundos) en el `title`. Sale de `messageTime` /
  `messageTimeTitle` (`public/chatFormat.js`, puro y testeado). El historial usa
  el `createdAt` de la fila (`getMessagesPage` lo incluye y `GET /api/sessions/:id`
  pide `withDates: true`; el historial que va al modelo **no** lo lleva) y lo que
  se dibuja en el turno usa la hora del momento; un mensaje sin fecha (historial
  viejo) queda **sin sello**, no se le inventa la de ahora. Lo miden
  `test/chatFormat.test.js` y `test/consolePanes.test.js`.
- **URLs clickeables**: el renderer convierte las URLs sueltas (`http://`,
  `https://`, `www.`) en enlaces, **también dentro de un span de código**
  (`\`http://127.0.0.1:8000/x\``), con `target="_blank"` +
  `rel="noopener noreferrer"`: el click normal abre una pestaña nueva y el
  Ctrl/Cmd+click la abre en segundo plano (nativo del navegador). Solo
  `http(s)`: `javascript:`, `data:` y compañía nunca se vuelven enlace. Los
  mensajes del **usuario** (que van como texto plano) también se linkifican
  (`linkifyElement`, que arma nodos y nunca HTML).
- **Artefactos en el chat** (`public/artifacts.js`): un bloque de código `svg` o
  `html` se **renderiza en el mensaje**, sin archivo ni servidor: el SVG se
  muestra como `<img>` con una data URL (dentro de un `<img>` el SVG es inerte y
  su `<style>` no toca la consola) y el HTML va en un `<iframe sandbox>`
  (origen opaco, sin formularios ni navegación superior). El código original
  queda a mano en un `<details>` ("ver código") y hay un botón **abrir** que lo
  muestra en una pestaña nueva **dentro de un envoltorio con `<iframe sandbox>`**
  (`externalDocument`): abrir el HTML saneado como documento `blob:` heredaría el
  origen de la consola y una evasión del saneado por regex ya no estaría
  contenida. El saneado (`public/sanitize.js`) parsea con **`DOMParser`** y recorre
  el árbol: saca `script`/`iframe`/`object`/`embed`/`base`/`form`/`foreignObject`,
  todo `on*`, los nombres de atributo con caracteres de control y las URLs
  `javascript:`/`vbscript:`/`data:text/html`; un `<style>`/`<title>` cuyo texto
  esconde markup se va entero (es el resto de un mXSS, no estilo). Antes de parsear
  hace una **pre-limpieza textual** —defensa en profundidad y porque Chrome reporta
  una violación de CSP al ver un `on*=` inerte en un documento de `DOMParser`— y sin
  DOM (Node) cae al saneado por regex. El corpus de 21 payloads mXSS vive en
  `test/artifactsSanitize.test.js`: cada uno se ejecuta en un iframe sin sandbox y se
  inspecciona el árbol re-parseado. Se dibuja cuando el mensaje ya está
  completo (`enhanceArtifacts` en el evento `done` y en el replay de la sesión),
  nunca durante el streaming, para no recargar el preview en cada fragmento.
  **Visor en modal** (`#viewer-modal`): todo bloque de código suma un botón
  **ampliar** en su barra (y cada artefacto un **ver**) que lo abre en grande con
  pestañas **código** (gutter + resaltado) y **vista previa** (el mismo iframe
  sandbox / `<img>` del mensaje, con ancho por dispositivo), más `copiar`,
  `descargar`, `abrir` en pestaña y **maximizar** a pantalla completa. El visor
  no inventa un camino nuevo: sanea igual que el artefacto y suelta el iframe al
  cerrar para que un audio o una animación no sigan corriendo escondidos.
- **Las imágenes de las tools se ven**: la imagen de `screenshot` /
  `generate_image` se inserta **fuera** de la tarjeta (que es un `<details>`
  colapsado: una imagen escondida ahí es una imagen que el usuario no ve).
- **Visor de imágenes del chat** (`public/imageViewer.js`, `#image-modal`): toda
  imagen de la conversación —el adjunto del usuario (`msg-image`), la del markdown
  (`md-img`) y la de una tool (`tool-shot`)— es **clickeable** y se abre en un
  modal con **zoom** (±, rueda, doble clic, teclas `+`/`-`/`0`, 1:1), **maximizar**
  (misma clase `preview-maximized` que el visor de archivos, anclada con `inset`) y
  **arrastre** para moverla cuando está ampliada. El clic se atiende por
  **delegación** en el documento, así que las imágenes que llegan después
  (streaming, historial de SQLite, historial de la sesión) funcionan igual; antes
  la captura abría la imagen en otra pestaña (`window.open`).
- **Adjuntos que no son imagen** (pdf, docx, xlsx, zip…): el chat solo puede mandar
  **imágenes** como datos (`body.images` acepta `data:image/`), así que el resto se
  **sube al workspace** con `POST /api/files/upload` a `adjuntos/<nombre>`
  (`uploadAttachment` en `public/chat.js`; si el nombre está tomado suma `-2`, `-3`…).
  El composer los muestra como **chip** (tipo, nombre, tamaño, ✕) en
  `#attach-preview`, y al enviar el mensaje lleva el aviso de
  `attachmentNote`/`withAttachmentNote` (`public/chatFormat.js`, puro y testeado):
  la lista de rutas y «Leelos con read_document» para pdf/docx/xlsx — el agente los
  lee con `read_document` o `read`. El `<input id="image-input">` ya no filtra por
  `accept="image/*"`, y pegar/arrastrar atiende **cualquier** archivo (antes, soltar
  un PDF no hacía `preventDefault` y el navegador se iba al archivo). La carpeta
  destino se crea en la subida (`routes/files.js` hace `mkdir` del padre).
- **Gráficos de datos**: la tool `show_chart` se dibuja como **SVG propio**
  (`public/chart.js`, puro y testeado: barras, líneas y torta con paleta fija y
  todo el texto escapado) en una tarjeta `.chart-card`; se reconstruye al
  recargar desde el `tool_call` persistido. La CSP permite imágenes remotas
  (`img-src` incluye `http:`/`https:`) para las imágenes del markdown.
- **Composer compacto en móvil** (`syncComposerCompact` en `public/chat.js`): en
  reposo (`is-compact`, `max-width: 820px`) quedan solo input, botón de **3 puntos**
  y enviar. Es un **cajón manual**: lo abre el botón de 3 puntos y, como único
  automático, los **adjuntos** (es lo único que exige una acción: ver la vista previa
  y sacarlos). El **turno en curso** y la **cola no lo abren** — colapsado ya se ven
  el botón de detener, el de interrumpir y el cartel de la cola, y desplegarse solo le
  comía la pantalla al chat justo cuando el agente trabaja. `composerToolsOpen` es
  **tri-estado** (`null` = automático, `true`/`false` = elección de la persona, que
  manda; la regla pura es `composerCompact` en `public/chatFormat.js`) y
  `sendMessage`/`sendInterrupt` lo cierran al enviar. Ni el **foco** ni el **texto
  escrito** despliegan: el foco porque el composer está anclado abajo y desplegarse
  empuja la fila del input ~119 px durante el mismo toque que le dio el foco (el
  `click` caía en `#statusbar` o en `#model-pill`, los dos abren el modal — se sentía
  como "tocar el input abre el modal"), y el texto porque las pills desplegadas se
  comían media pantalla de chat mientras se escribía. Lo cubren
  `test/composerTools.test.js` y `test/consolePanes.test.js`.
- **Móvil limpio** (bloque *movil limpio* de `public/styles.css`, `max-width: 820px`):
  el teléfono arranca sobre un lienzo liso: se pisan `--bg`/`--page-bg`/`--panel`/
  `--rail`/`--theirs`/`--border` en el **tema claro** (blanco y gris muy suave; el
  oscuro conserva su paleta), el `topbar` pierde la barra (sin fondo ni filete) y
  sus accesos pasan a **círculos de 42 px** con relieve suave. El inicio es un
  **saludo** centrado (`empty-brand` en sans de 30 px, `empty-sub` en `--muted`) y
  cada sugerencia de `.empty-hints` es una **tarjeta** (borde, radio 18, sombra de
  1 px, `kbd` como título en negrita y la descripción debajo en `--muted`). El
  `composer` es una sola tarjeta blanca de radio 26 con el **textarea sin borde**
  (el foco se marca en la tarjeta con `:focus-within`), el botón de 3 puntos sin
  fondo y enviar como círculo del acento. Con las herramientas **desplegadas** (⋮) el
  texto va primero: el composer reordena sus filas con `order` (`composer-row` 1,
  `composer-top` 2, `composer-status` 3), así las pills de contexto (carpeta,
  objetivo, modo) quedan debajo del texto y de los botones en vez de empujarlo.
  Son superficies de móvil: si el usuario
  elige colores propios, sus variables en línea (`deriveCustomVars`) ganan. El
  escritorio no se toca (mismo `topbar`, misma marca en serif, mismo composer).
  Lo miden `test/consoleTabs.test.js` (4 anchos, sin scroll horizontal y controles
  ≥28 px) y `test/composerTools.test.js` / `test/composerLegibility.test.js`.
- **Módulos de la consola** (`public/`): `app.js` es solo el **entry** (imports +
  top-level wiring + `boot()`); la lógica vive en `core.js` (DOM/HTTP/`state`),
  `chrome.js`, `chat.js`, `cards.js` (tarjetas de tools/permisos/preguntas/plan),
  `chatFormat.js` (formato puro, testeado), `artifacts.js` (svg/html renderizados
  en el mensaje), `objective.js` (chip, formulario y tarjeta del objetivo),
  `agentsReport.js` (informe y prompt de `/evaluar-agents`, puro y testeado),
  `imageViewer.js` (visor de imágenes del chat: modal con zoom y maximizar),
  `sessions.js`, `commands.js`,
  `voice.js`, `settings.js`, `settingsNav.js` (mapa de secciones de ajustes, puro),
  `explorer.js`, `staticServer.js` (formulario de `/static-server`) y `system.js`;
  `boot.js` (y `landing/boot.js`) aplican tema/fuentes
  antes del primer paint. `core.js` no importa de
  los demás (a través de él `$`, `api`, `setCsrfToken`); los ciclos restantes se
  cruzan solo dentro de funciones, nunca en tiempo de evaluación.
  `test/consoleModules.test.js` valida el grafo (cada import resuelve, y ningún
  ciclo se usa al cargar), `test/consoleSmoke.test.js` abre la consola en el
  navegador headless y exige cero errores de consola, y `test/consoleTabs.test.js`
  la recorre en **4 anchos** (1280/820/390/360): cada vista y panel se muestra,
  sin scroll horizontal, con la navegación de ajustes funcionando (buscador,
  Enter, Escape, volver, palette) y ningún control táctil bajo de 28 px.
- **Temas y CSS** (`public/styles.css`): **dos temas** (`light`/`dark`), sin
  presets de paleta: la clara la declara `html[data-theme='light']` y la oscura es
  `:root`. Cada tema declara las mismas variables; la sintaxis usa
  `--tok-*` (ocho tokens) y el estado de grabación/manos libres `--live`.
  En Ajustes → **Apariencia** cada tema guarda hasta **tres colores
  editables** (`bg`/`text`/`accent`, `#rgb`/`#rrggbb`). Sin colores propios se
  usa la paleta del tema tal cual; con alguno, `deriveCustomVars` (puro y testeado)
  reconstruye la paleta: las superficies (`--panel`/`--rail`/`--theirs`/`--solid`)
  conservan su alpha y el salto de luminosidad; texto y acento se usan tal como
  se eligen (con `ensureContrasts` corrigiendo solo la luminosidad si no llegan a
  los pisos WCAG); los secundarios y tintes se derivan del fondo; la sintaxis rota
  con el acento y los estados (`danger`/`ok`/`warn`/`info`/`live`) mantienen su
  tono, ajustados solo si el fondo nuevo les quita contraste. Así el fondo y los
  colores elegidos no desentonan con el resto.
  `boot.js` aplica las variables ya derivadas (`vars`) antes del primer paint.
  Las cachés viejas se migran solas (`theme: 'mocha'` → tema oscuro;
  `paper`/`github` → tema claro; `bgLight`/`bgDark` → color del tema). El login
  (`landing/`) alterna los dos temas con `nextTheme`.
  La **tipografía** es un combo de tres familias (`FONT_PRESETS` de
  `public/appearance.js`: Clásico, Sistema, Inter, Roboto, Google Sans,
  Montserrat, Poppins, Lato, Open Sans y Noto Sans JP) y cada una inyecta su hoja
  de Google Fonts con `loadFontPreset`; los ids se validan también en
  `src/lib/appearance.js` (`FONT_IDS`).
  `test/themes.test.js` + `test/themeCss.js` verifican completitud de variables y
  que cada tema coincida con el CSS (`metaColor` y los tres colores editables),
  además de los **pisos de contraste WCAG** (texto principal 7:1, texto de UI y
  estados 4.5:1, sintaxis y `--live` 3:1) sobre el CSS real; los valores se
  ajustan conservando tono/saturación (HSL). El HTML de la consola no debe traer
  scripts/handlers inline (la CSP los
  bloquearía). Los estilos nuevos van con los bloques táctil
  (`min-height/min-width` 40 px, inputs a 16 px para que iOS no haga zoom; el
  alto de los botones va con el layout angosto `max-width: 820px` y no con
  `pointer: coarse`, que en una pantalla táctil ancha los dejaba más grandes que
  en escritorio) y
  `prefers-reduced-motion` (apaga pulsos y transiciones; los loaders de progreso
  quedan).
- **Nombre de la app instalada (PWA)**: `/manifest.webmanifest` ya no es un
  archivo fijo. El server lo arma en runtime (`createManifestHandler` en
  `src/server.js`) con `appName` de `app.json` o, si está vacío, con el nombre de
  la PC (`os.hostname()`, `src/lib/appName.js`): `name` = `Tamnora Harness · <PC>`
  y `short_name` = `<PC>`, que es la etiqueta del ícono (el launcher de Android la
  corta, por eso el default no lleva "Tamnora" adelante). Se sirve con
  `no-cache` + `ETag` para que el teléfono revalide y tome el nombre nuevo; con
  `--static` el manifest lo pone el usuario y se sirve tal cual. El campo vive en
  Ajustes → **Apariencia** ("nombre de la app", `PUT /api/settings { appName }`):
  así dos PCs no dejan dos íconos con el mismo nombre en el mismo teléfono. Un
  ícono ya instalado puede tardar en renombrarse: si no cambia, hay que borrarlo
  y volver a instalarlo.
- **UX de la consola**: las acciones destructivas (deshacer, borrar mensajes,
  eliminar entidades, actualizar) usan el modal de confirmación accesible
  `showConfirm` (`core.js`, `<dialog>` con Escape y foco inicial), no
  `window.confirm`. Un `401` (cookie vencida) redirige al login (`/landing`) en
  vez de llenar la UI de toasts; los inputs tienen `aria-label`, el foco de
  teclado es visible (`:focus-visible`), `body` reserva el safe-area del notch
  (`env(safe-area-inset-bottom)`), las regiones que cambian solas son
  `aria-live`/`role="status"` y el scroll animado pasa por `scrollBehavior()`
  (`core.js`), que respeta `prefers-reduced-motion`
  (`test/accessibility.test.js`). Los listados vacíos dicen qué hacer
  (`emptyState` en `core.js`), no solo "sin datos".
- **Actividad de tools colapsable**: las tarjetas de tools de lectura
  (`read/list/glob/grep/fetch_url/git_*`) salen **colapsadas** (y `task`); al hacer
  click se despliega args + resultado. El SSE manda un `preview` (no el volcado
  completo): el resto se pide a `tool-result?callId=`. `renderStored` correlaciona
  los `role:'tool'` con sus `tool_calls` por `tool_call_id` para que el detalle
  sobreviva a un reload.
- **Colores ANSI en el modal de logs de procs**: `npm run build` (Vite en Windows,
  sobre todo: `picocolors` asume color en `win32` aunque el stdout sea un pipe)
  escribe códigos de escape que en el `<pre>` se veían como `[36m`, con un `ESC`
  suelto adelante. `public/ansi.js` los interpreta (SGR 0-9, 30-37/40-47, 90-97/
  100-107, 256 y truecolor; el resto de las CSI y las OSC se descartan) y
  `renderProcLog` (`explorer.js`) arma **nodos** con `textContent`, no HTML: un
  `<span>` por tramo con la clase de su color (`ansi-fg-*`/`ansi-bg-*`, variables
  `--ansi-*` en los dos temas) o el RGB en línea cuando el color no es de la
  paleta de 16. El polling compara contra `ansiText(clean)` (el texto sin
  secuencias, que es lo que queda en `textContent`) para no repintar de más. Lo
  cubren `test/ansi.test.js` (parser y contraste de la paleta) y
  `test/procsLogsAnsi.test.js` (proceso real → modal, en el navegador).
