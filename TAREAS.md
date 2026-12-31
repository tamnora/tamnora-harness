# TAREAS

## Pendientes

- [ ] **Coordinador + trabajos en segundo plano** (`docs/coordinador.md`): charlar con el agente principal mientras otros agentes trabajan. **Tanda 1 (server) hecha** (2026-12-31): `task({ background: true })`, `lib/jobs.js` con las barandas, columnas nuevas de `agents`, eventos `job_start`/`job_end`, rutas `/api/jobs` y el mensaje `job` con el resumen; tests en `server/test/jobs.test.js`.
  - **Tanda 2 (consola) hecha** (2026-12-31): barra de trabajos sobre el composer (`public/jobs.js` + `public/jobsFormat.js`), `/jobs` y `/jobs stop`, campo `jobs` en `/api/state` y en `diffState`; tests en `test/jobsFormat.test.js`, `reconcile.test.js` y `jobs.test.js`.
  - **Tanda 2.5 (permisos fuera del turno) hecha**: un `ask` de un job aparece en `/api/state` y se aprueba con `POST /api/permissions/:id`; test en `jobs.test.js`.
  - **Tanda 3 (auto-reporte) hecha**: `server/src/lib/jobReport.js` (`reportJobTurn`), `jobs.report` `auto|manual` (default `auto`) en `config.jobs`; el turno de reporte **no** puede lanzar trabajos (evita el bucle) y espera a que la sesión quede libre; 2 tests en `jobs.test.js`.
  - **Tanda 4 (ajustes) hecha**: bloque «Trabajos en segundo plano» en Ajustes → Límites (`#jobs-max-*`, `#jobs-report`), `PUT /api/settings { jobs }` → settings `jobLimits` / `jobReport`, y `jobs.limits` es un getter (se aplican en el acto, sin reiniciar). Test en `jobs.test.js`.
  - **Coordinador completo**: no queda nada pendiente de este diseño.
  - Nudo: `task` es síncrono (`await runAgent` en `lib/tasks.js`) y el subagente hereda el `signal` del turno; `clearSessionEvents` borra todo al arrancar el turno siguiente. El diseño propone `task({ background: true })`, `server/src/lib/jobs.js`, eventos `job_start`/`job_end` y `clearSessionEvents` filtrando por `agent_id IS NULL`.
  - **Barandas obligatorias** (lo que pidió Daniel): que los agentes **no se multipliquen** ni terminen 150 agentes sueltos. Sin anidamiento (profundidad 1), topes de jobs activos (sesión y global), por turno y por sesión, tope de duración y de tokens, un solo job escribiendo por workspace, kill switch (`/jobs stop all` + botón) y **rechazo visible al modelo** (no cola silenciosa). La tabla completa está en «Barandas» del diseño.

- [x] Terminar de leer `cli/src/commands/server.js` y `cli/src/commands/bridge.js` para describir con exactitud flags y flujo (URL + QR, Tailscale).
  - Leídos completos (server.js 322 líneas, bridge.js 256) más `core/src/tunnel.js` y `cli/src/lib/qr.js`.
  - `server`: `--init` | `--stop` | `--reload` | `--status` | `--logs [-f/--follow]` | `--stream`/`--foreground`; opciones `--port` (4517), `--host` (127.0.0.1), `--dir`, `--home`, `--force`, `--web` (opt-in), `-y/--yes`. En segundo plano hace `spawnDetached` del mismo bin con `--stream` y escribe `runtime.json` + `.tamnora.pid`; espera el arranque 30 s (tick 400 ms) y si falla muestra las últimas 8 líneas del log. `--web` viaja al hijo porque el hijo es quien hace `listen()`.
  - `bridge`: `--start` (default) | `--reload` | `--stop` | `--status` | `--foreground`; opciones `--tunnel <provider>` (`tailscale`/`ts`, default de `app.tunnel.provider`), `--port`, `--home`, `--insecure`, `--verbose`. Valida provider ≠ `none`, exige usuario configurado (salvo `--insecure`), hace `probeTailscale` y lanza el hijo con `TAMNORA_BRIDGE_CHILD` (espera 90 s).
  - Flujo de URL: `tailscale status --json` → `DNSName` → `tailscale serve --bg http://127.0.0.1:<port>` (fallback `serve --bg <port>`) → `https://<dnsName>` (sin `:443`). El QR (`qrTerminal(url, 2)`, medios bloques) lo imprime solo el hijo en primer plano, o sea `--start`/`--reload`, no `--status`.
  - Detener es puntual: `tailscale serve --https=443 off`, no `serve reset` (borraría los handlers de preview en 8443/10000).
- [x] Diseñar la mejora del agente autónomo que no se detenga hasta lograr el objetivo: criterio de éxito verificable, checkpoints, reintentos con backoff, presupuestos y escalado a humano cuando no progresa.
  - Diseño en `docs/agente-por-objetivo.md` (punto de partida real: `runAgent` con `MAX_TOOL_ROUNDS = 0`, `NO_PROGRESS_LIMIT = 2`, `repeatLimit` 3, presupuestos y wrap-up; `checkpoints.js` indexado por `sessionId` + `turnId`).
  - Loop externo del harness (`runObjective`) que verifica criterios ejecutables (`run` bash o `url` GET) después de cada intento; `runAgent` no se toca. `stopReason` nuevos: `objective_met`, `needs_human`, `gave_up`.
  - Tres reintentos separados: transporte (`withRetry`, ya existe), verificación (criterio flaky, `[2 s, 5 s]`) e intento (backoff `[0, 5, 15, 45] s`).
  - Tres frenos: `maxAttempts` (5), presupuesto del objetivo (`maxTokens`/`maxDurationMs`) y hash de no-progreso entre intentos (criterios que fallan + salida + archivos tocados, repetido 2 veces).
  - Escalado por el broker de `ask_user` (seguir / cambiar criterio / volver al checkpoint / darlo por imposible), con degradación a `needs_human` sin UI.
  - Permiso con alcance: autorizar una vez los comandos declarados en los criterios, en vez de `bash` entero.
- [x] Implementar el agente por objetivo, **fase 1** (verificar): `core/src/agent/objective.js` (normalizar criterios, evaluar contra `exitCode`/`status`/`stdout`, informe), `core/src/tools/criteria.js` (`run` con spawn + scrub de entorno, `url` con GET y timeout) y `core/src/agent/runObjective.js` (intentos + reintento de verificación). 21 tests en `core/test/objective.test.js`; `pnpm lint` y `pnpm test` en verde (593 tests).
  - Decisión de la fase: `criteria.js` **no** bloquea hosts privados (a diferencia de `fetch_url`), porque el criterio típico es `http://127.0.0.1:4517/api/health`. Es menos privilegio que el `bash` que el agente ya puede correr.
  - `runObjective` recibe `runAttempt` y `verify` inyectados: `runAgent` no se toca y el loop se testea sin proveedor.
  - Bug encontrado y corregido por los tests: el contador `attempts` devolvía `maxAttempts + 1` al rendirse y 1 al abortar antes del primer intento.
- [x] Cablear el objetivo al server y al CLI (fases 2 y 4 parciales): `server/src/lib/objectives.js` (criterios con `evaluatePermission('bash')`: `allow` corre, `deny` no ejecuta, `ask` pregunta una vez por comando), `POST /api/chat` acepta `objective` (queda en `meta.objective`), eventos SSE `objective`/`verify`, `stopReason` `objective_met`/`gave_up` con `continuable: false` al cumplir, y `tamnora run --goal/--criteria/--url` (repetibles, sale 0 solo si se cumplió). 7 tests nuevos en `server/test/objective.test.js`; `pnpm lint` y `pnpm test` en verde (600 tests).
  - Dos bugs que encontraron los tests: el verificador llamaba a `approve` sin mirar la política (en `deny` preguntaba y quedaba colgado), y `continuable` daba `true` con el objetivo cumplido.
  - Un fallo que no va a cambiar por reintentar (permiso denegado) viaja con `retryable: false` y no espera el backoff de verificación.
  - `buildAttemptMessages` vive en el core (texto puro) para que el CLI no dependa del server.
- [x] Modo **Autónomo** en la consola: modo `autonomo` en `modes.js`, ítem en el pill, chip del objetivo en el composer (`public/objective.js`: `<dialog>` con filas comando/URL), tarjeta con ✓/✗ por criterio desde los eventos `verify`, guardado por sesión (`sessionView` expone `objective`; `POST`/`PUT /api/sessions` lo aceptan y `null` lo borra).
  - Seguridad: el objetivo **solo corre en modo Autónomo**. Pedirlo explícito en Build es `400`; el guardado se ignora fuera de ese modo (antes se habría verificado en cualquier modo, sin chip visible para sacarlo).
  - Un objetivo inválido por `PUT /api/sessions` ahora es `400` en vez de guardarse como `null`: un typo ya no borra el objetivo bueno.
  - Bug que encontró el test de UI: el botón *guardar* tenía dos handlers y el primero cerraba el diálogo antes de validar, así que guardar vacío cancelaba en silencio. Unificado.
  - Tests: `server/test/objectiveUi.test.js` maneja la consola en el navegador headless (chip oculto en Build, visible en Autónomo, diálogo, guardar, desborde y botón tocable) y `server/test/objective.test.js` cubre el gate por modo y el 400. `.tmp*/` al `.gitignore` (tenía una casa con `app.json`).
- [x] Tarjeta del objetivo **al recargar**: el server guarda la verificación como mensaje `role: 'assistant'`, `name: 'objective'` (JSON con `goal`/`attempts`/`met`/`results`); `renderStored` la reconstruye (`renderStoredObjective`) y `NON_CONTEXT_NAMES` (`core/src/agent/compact.js`) la excluye del contexto del modelo, igual que la marca de compactación. Sin migración de esquema.
- [x] Frenos del loop: `progressFingerprint` (criterios que fallan + detalle + archivos tocados) con `NO_PROGRESS_REPEATS = 2` → `reason: 'no_progress'`; presupuesto del objetivo (`maxTokens`/`maxDurationMs` en la declaración, acumulado entre intentos y chequeado antes del siguiente) → `reason: 'budget'`; `reason` viaja en el `done`.
  - Dos correcciones que salieron de los tests: con huella de 1 el loop cortaba runs que fallaban igual dos veces y convergían a la tercera; y la huella **no** incluye la salida cruda (un timestamp la cambiaría siempre y taparía el no-progreso).
  - El test de UI del recargado espera condiciones (`waitFor`) en vez de tiempos fijos: con la suite completa el sidebar tarda más y era intermitente.
- [x] Escalado y cierre honesto: el `done` marca `needsHuman` y la consola ofrece la decisión con botones (sin pausar el run, porque el broker de preguntas espera 15 min); el chip dice `✗ objetivo sin cumplir · motivo` en vez de `✓ terminado`, y `fraseFin` narra el resultado.
- [x] Checkpoints por intento: `attempt` dentro de cada entrada del manifiesto (la clave sigue siendo el id del mensaje para no romper `rewind`).
- [x] Frenos declarables: campos de intentos/tokens/minutos en el diálogo y `--attempts`/`--max-tokens`/`--max-minutes` en el CLI (antes solo por JSON a mano).
- [x] La huella de no-progreso recibe los archivos que tocó cada intento (`createAttemptFiles` en el seam `tool.before`): antes corría solo con criterios y detalle. Lo cubre `server/test/objectiveFrenos.test.js`, que distingue `reason: attempts` de `no_progress` por el camino real.
- [x] Sitio al día: el roadmap 01 de `servidor.html` pasa de "en diseño" a "disponible" y la home suma la feature **Autónomo**.
- [x] Objetivo en todos los canales: Telegram, REPL y el scheduler (antes solo `POST /api/chat` y `tamnora run`).
  - La regla vive en `server/src/lib/objectiveTurn.js` (`objectiveForSession`): el objetivo sale de `meta.objective` de la sesión y **solo corre en modo Autónomo**, igual que en la consola.
  - Telegram: los intentos se repiten dentro del mismo mensaje editado, el permiso de los criterios se pregunta con los botones de siempre, y el cierre es el informe.
  - Scheduler: sin UI, los criterios se autorizan porque la tarea ya corre con `yes: true`; el `done` lleva el informe y el `stopReason` del objetivo.
  - REPL: `/objetivo <texto>` y `/criterio <comando|url>` (una URL se verifica con GET, el resto como comando). `ask` se deniega salvo `--yes`, como en `run`.
- [x] Actualizar el sitio con server/bridge como protagonistas y una sección de mejoras futuras.
  - Commit `592b7fe`: `index.html` reorientado (hero, kicker, features, quickstart con `server --init` + `bridge`), página nueva `servidor.html` (816 líneas: piezas del server, recetas, tabla de rutas de la API, casos de uso y roadmap de 8 propuestas, con la 01 en "en diseño" justo arriba), y `servidor.html` enlazado en la nav y el pie de las 5 páginas. `pages.css` con los estilos de `pieces`, `recipe` y `roadmap`.
- [x] `caracteristicas.html`, `documentacion.html` y `dashboard.html`: contenido propio de server/bridge en cada una.
  - `caracteristicas.html` ya lo tenía: el tab **Server** (13 viñetas con `tamnora serve`, login, runs durables, vista previa con varios túneles, procs, `tamnora bridge` con Tailscale y QR, actualización con un click). No se duplicó nada.
  - `documentacion.html` ya tenía la sección **Server y acceso remoto**; se completó con lo que faltaba del código: `server --init --web` y `bridge --start/--status` en el bloque de comandos, más dos párrafos con los **subcomandos del bridge** (`--start`, `--status`, `--reload`, `--stop`, `--tunnel`, `--insecure`), el **stop puntual** (`tailscale serve --https=443 off`, que deja vivos los túneles de preview) y que abrir el navegador es opt-in con `--web`.
  - `dashboard.html` no tenía nada: pestaña **Server** nueva con el puerto (4517), los túneles del pool (`:8443`, `:10000`), los procs, la tarjeta del **bridge** (URL privada + QR, entra por loopback, stop puntual) y la tabla de **control del server**. Verificado en el navegador headless (4 KPIs, 2 tarjetas, tabla, botón con su aviso, 5 pestañas, cero errores de consola y sin scroll horizontal).
- [x] Resolver la discrepancia entre la doc de multi-túnel y la implementación de un solo túnel (o ajustar el texto o implementar el mapa `port -> httpsPort`).
  - Verificado: `harness/packages/server/src/routes/preview.js` ya implementa el mapa `port -> httpsPort` (`Map` por puerto local, pool `[8443, 10000]`, persistido en `<casa>/previews.json`). `server/test/preview.test.js` prueba dos túneles conviviendo. La doc de `caracteristicas.html` coincide con el código.
- [x] Verificar las cifras (tools, proveedores, secciones) antes de dejarlas en el sitio.
  - **Tools locales: 21** (`TOOL_NAMES` y `TOOL_DEFINITIONS`). El sitio decía 19 en la home y en características; corregido, junto con el ejemplo `✓ 21 tools disponibles` y el chip de la tarjeta *fetch_url + git tools* del dashboard (decía 12 y son 5).
  - **Proveedores: 14** (`PROVIDERS` = OpenRouter + 11 presets de OpenAI-compatible + el genérico + Ollama). Correcto.
  - **Secciones de ajustes: 13** (`SETTINGS_GROUPS` de `settingsNav.js`: 4 + 5 + 3 + 1). Correcto.
  - «5 piden aprobación» (dashboard) sale de `DEFAULT_PERMISSIONS`: `ask` en `write`, `edit`, `bash`, `git_commit` y `generate_image`. `127.0.0.1:4517` coincide con el default del server.

## Ideas a evaluar (anotadas 2026-12-07)

- [x] **Llamar subagentes desde el chat por nombre** (`@luke`). **Hecho**: `lib/mentions.js`
  resuelve la mención antes de abrir el SSE (si el id no existe responde 400 con los
  habilitados, en vez de que lo tome el agente principal en silencio) y agrega una
  directiva de sistema para delegar con `task`.

- [x] **Comando `/autoskill`** para <https://autoskills.sh/>. **Hecho**: es un CLI de npm
  (`npx autoskills`), no una API, así que no se reimplementó: `POST /api/autoskill`
  corre el oficial en la carpeta de la sesión, en seco (`--dry-run`) por default, y el
  comando de la consola pide confirmación antes de instalar.

- [x] **Iniciar con Windows** (arranque automático). **Ya existía** (`tamnora autostart
  install`: `.vbs` + acceso directo en Startup). Lo que faltaba era poder verlo: se
  agregó `tamnora autostart status`.

- [x] **`tamnora uninstall`**. **Hecho**: detiene el server y quita el arranque
  automático; **no** borra la casa salvo `--purge` (tiene historial y API keys) y **no**
  corre `npm uninstall -g` por su cuenta: indica el comando. Sin `--yes` sólo muestra
  qué haría.

## Mejoras propuestas (anotadas 2026-12-12)

### Hecho en esta sesión

- [x] **Visor de artefactos en modal** (`public/artifacts.js`, `#viewer-modal`):
  todo bloque de código suma `ampliar` y cada artefacto `svg`/`html` un `ver`. El
  modal tiene pestañas **código** (gutter + resaltado) y **vista previa** (iframe
  sandbox / `<img>`), ancho por dispositivo, `copiar`, `descargar`, `abrir` y
  **maximizar**. `enhanceArtifacts` engancha el visor en los bloques ya renderizados.
- [x] **Abrir fuera de la consola sin heredar el origen**: `externalDocument`
  envuelve el `html`/`svg` en un documento sin scripts con `<iframe sandbox>`
  (`<img>` para el SVG); antes el blob era del origen de la consola.
- [x] **Maximizado a prueba de zoom**: el modal usa `inset: 0` + tarjeta `100%`
  en vez de `100vw`/`100dvh` (la escala de la apariencia aplica `zoom` al `<html>`
  y los `vw`/`vh` se multiplicaban). Test: `test/fileModal.test.js` con zoom 1 y 1.25.
- [x] **Aviso de instrucciones grandes** (`core/src/config/instructions.js`):
  mide bytes/tokens y compara contra umbrales (`instructionsWarn`) y contra el
  porcentaje de la ventana cuando se conoce. Avisa en `doctor`, `run`/`repl`, el
  log del server, `/api/health` y un toast de la consola; **no recorta**.
- [x] **Consola de shell a la izquierda**: `! comando` abre un panel con
  historial, cwd, copiar y **agregar al chat**; esa acción guarda una nota de
  contexto con `POST /api/sessions/:id/note` sin correr el modelo.
- [x] **Procesos con proyecto**: la card muestra el proyecto del `cwd`, separa
  las acciones en otra fila y el estado vacío de procs ya tiene padding lateral.
- [x] **Dos temas con presets y colores propios**: solo Claro y Oscuro, cada uno
  con su preset (Papel/GitHub, Oliva/Mocha) y tres colores editables (fondo,
  texto, acento) guardados en `app.json`. `deriveCustomVars` reconstruye el resto
  de la paleta (superficies con alpha y luminosidad, secundarios, sintaxis
  rotada con el acento) y `ensureContrasts` mantiene los pisos WCAG; los estados
  conservan su tono. Migración de ids viejos y de `bgLight`/`bgDark`; `boot.js`
  aplica las variables antes del primer paint. Tests de contraste y de navegador.
- [x] **Card "VOS" con fondo**: el mensaje del usuario usa `--mine-soft` con
  esquinas redondeadas, además del borde izquierdo.
- [x] **Iconos por tipo en estructura**: `public/fileIcons.js` clasifica por
  extensión y nombre (código, doc, config, datos, imagen, comprimido, lock,
  media, pdf) y el árbol pinta el glifo con el color del tema. HTML (`<>` rojo),
  JS/TS (llaves ámbar) y CSS (`#` verde) tienen glifo y color propios. Tests:
  unitario de la clasificación y de que cada glifo exista, y navegador sobre el
  árbol real.
- [x] **`/static-server`**: formulario con runtime (NodeJS incluido, Python,
  Python 3, PHP), carpeta del proyecto (raíz o subcarpeta, lista desde
  `/api/files/dirs`) y puerto (8000 → 8080 si está ocupado, editable).
  `POST /api/static-server` valida, arranca en procs, devuelve la URL y
  opcionalmente la abre en la vista previa. Tests: unitario del armado de
  comandos y puertos, integración real sirviendo una carpeta, y UI en navegador.
- [x] **`/instrucciones` y `/evaluar-agents`**: `/init` pasa a llamarse
  `/instrucciones` (con `/init` como alias). El comando nuevo mide las
  instrucciones con `auditInstructions` (core, puro) y `GET /api/instructions`
  (bytes, tokens, % de la ventana, secciones más pesadas, reglas por path), dibuja
  el informe en el chat y le pasa los números al modelo para que arme el plan de
  corte. No escribe hasta el OK; `/evaluar-agents aplicar` lo ejecuta. Tests:
  unitario de la auditoría y del informe, e integración de la ruta.

### Hecho el 2026-12-13

- [x] **Comandos de máquina**: `/reiniciar-pc` y `/apagar-pc` (confirmación de
  peligro, `POST /api/power`, solo loopback; en Windows `shutdown /s|/r /t 5`, que
  deja salir la respuesta y se cancela con `shutdown /a`).
- [x] **`/inicio-automatico`**: consulta `GET /api/autostart` y hace lo contrario de
  lo que encuentra (instala o quita), siempre confirmando. Corre el mismo
  `tamnora autostart install|remove --home <casa>` del CLI; la ruta del lanzador se
  importa de `cli/src/commands/autostart.js`.
- [x] **`/full-autonomo si|no`**: full autónomo por sesión
  (`GET/POST /api/sessions/:id/autonomy`). Reusa el auto-approve del botón
  *autorizar todo* y **además** contesta los `ask_user` con `full autónomo: decidí
  vos` en vez de emitir el formulario (que esperaba 15 min).
- [x] **Lectura de proyectos vecinos** (seudo-tool `read_outer`, default `ask`):
  `read`/`list`/`glob`/`grep` pueden salir del workspace hacia la carpeta que lo
  contiene, pidiendo permiso con la ruta exacta. `write`/`edit` siguen confinados.
  El permiso se edita en Ajustes → Agente.
- Tests: `core/test/outerRead.test.js` (7) y `server/test/system.test.js` (9).
  `pnpm lint` en verde y suite completa: 766 tests, 763 pass, 0 fail, 3 skipped.

### Hecho el 2026-12-14

- [x] **El esquema de la base en un modal grande y a mano desde el chat**: la
  pestaña *Base de datos* de Ajustes suma **ampliar**, que abre el mismo canvas
  arrastrable en `#dbschema-modal` (hasta 1180 px de ancho) y además **maximiza**
  a pantalla completa con la clase `preview-maximized` (`inset: 0`, no
  `100vw/100dvh` por el zoom de la apariencia). No hay dos canvas: los nodos del
  panel (`#dbschema-summary`, `#dbschema-toolbar`, `#dbschema-canvas-wrap`) se
  **mudan** al `#dbschema-modal-body` al abrir y vuelven al panel al cerrar, así
  que el arrastre, el zoom, el auto layout y el guardado (`PUT
  /api/db-schema/layout`) son los mismos; al cerrar se redibujan las curvas y se
  re-encuadra el zoom. La tool `db_schema` deja en el chat una tarjeta
  (`.schema-card`, `addSchemaCard`) con el motor, el conteo de
  tablas/columnas/relaciones, los nombres de las tablas y un botón **ver
  esquema**; se dibuja al llegar el `tool_result` y en el replay de la sesión, y
  no aparece si no hay esquema guardado. Tests:
  `server/test/dbSchemaModal.test.js` (2, en navegador: modal, arrastre adentro,
  maximizar, vuelta al panel y la tarjeta del chat abriendo el modal). Doc:
  `docs/consola-cliente.md`.
- [x] **El test del canvas dejó de ser intermitente**: `dbSchemaCanvas.test.js`
  esperaba 700 ms fijos después de *auto layout* y leía las posiciones del DOM;
  con la suite completa el `PUT /api/db-schema/layout` llegaba después y la
  aserción contra `schema.json` fallaba (316px vs 160px, le pasó al `npm
  publish` de la 0.30.3). Ahora espera a que las tarjetas cambien de lugar
  (100 × 100 ms). Commit `386ac2c`.
- [x] **La suite dejó de tardar 6 minutos** (medido el 2026-12-14: 350 s de pared,
  954 s de suma de los tests, con 8 hilos escalando solo 2,7×):
  - **`consoleModules` · «los ciclos son seguros»: 61 s → 0,4 s.** El análisis
    era cuadrático: `profundidadEn` llamaba a `sinCadenas(src)` por cada
    statement y `sinDiferidos` hacía `s.slice(i)` en cada vuelta. Ahora
    `profundidades(limpio)` arma el array de profundidades una vez por módulo,
    `statementsTopLevel` recibe el `limpio` ya calculado y `sinDiferidos` busca
    los cortes por índice (regex sticky para `function`). Verificado con un
    script que compara vieja vs nueva sobre los 4282 statements de los 32
    módulos: **0 diferencias**.
  - **`objectiveFrenos` (2 tests): 70 s → 4 s.** Los backoffs del loop del
    objetivo ahora salen de la config: `tamnora.json` →
    `objective: { attemptBackoffMs, verifyBackoffMs }` (defaults del core,
    `objectiveBackoff` en `server/src/lib/objectives.js`, usado por el chat
    HTTP, el scheduler y Telegram). Los tests los ponen en `[0, 0]`, con la
    misma cantidad de reintentos que los defaults. Igual en `objective.test.js`
    (30 s → 11 s).
  - **`TAMNORA_TEST_SIN_NAVEGADOR=1 pnpm test`: 350 s → 45 s.** Los 26 archivos
    que abren Chrome (508 s de los 954 s) toman el gate de `test/helpers.js`
    (`HAY_NAVEGADOR` / `SIN_NAVEGADOR`, que además dice el motivo del skip).
    `pnpm test` a secas y la release los corren siempre.
- [x] **La suite ya no se cuelga** (2026-12-14): 79 de los tests de navegador no
  declaran `timeout` propio y `CdpConnection.send` no tenía tope, así que un
  Chrome que no contestaba dejaba la corrida trabada para siempre.
  - `harness/scripts/test.mjs` y `core/package.json` pasan
    `--test-timeout=120000`: el test vencido sale `cancelled` y la corrida termina
    con **exit 1** (verificado con un test que no resuelve nunca). El `timeout`
    propio de cada test sigue mandando.
  - `CdpConnection.send` (`core/src/browser/index.js`) rechaza a los 30 s con
    "el navegador no respondió a <método>" y limpia el `pending`, así el fallo
    dice qué pasó. Tests en `core/test/browser.test.js` (3, con un WebSocket de
    mentira: timeout, respuesta OK y socket caído).
  - `captureScreenshot` ya no hace `.catch(() => null)` con el `preScript`: ese
    silencio convertía un Chrome colgado en `preScriptResult: null` y el test
    fallaba con "el script no devolvio resultado". Ahora sale el error real.
  - Los argumentos de quien invoca (`pnpm test --test-name-pattern=…`) van **antes**
    del glob en `test.mjs`: después, Node los tomaba como archivos de test.
  - `dbSchemaUi.test.js` esperaba 400 + 500 ms fijos a que la consola booteara y
    con la suite completa fallaba ("el panel quedo activo"); ahora espera
    `dataset.boot === 'ok'` y a que el panel tenga las tarjetas. Igual
    `staticServerUi.test.js`: esperaba 500 ms fijos al datalist de carpetas (que
    se llena con un fetch) y ahora espera a que aparezca la primera opción.
- [x] **`/db-structura`** (2026-12-14): comando de la consola con prompt fijo
  (`DB_STRUCTURE_PROMPT` en `public/chat.js`, alias `/db-schema`) para que el
  agente arme/actualice el esquema con la tool `db_schema`: leer primero, importar
  el DDL si hay, revisar columnas y relaciones, no tocar el código de la app.
  Está en la tabla `COMMANDS` (menú `/`), en la palette (Ctrl+K) y tiene su
  `case` en `runCommand`. Test: `server/test/dbStructuraCommand.test.js`.
- [x] **UI del canvas del esquema** (2026-12-14): la fila de una columna con FK
  ahora va en dos líneas (`→ tabla.columna` abajo, a lo ancho) y la tarjeta no
  desborda; el toolbar trae la leyenda de marcas (PK / NN / UNIQUE / → FK) y la
  ayuda del zoom; con el puntero sobre una tarjeta se resaltan sus relaciones
  (`path.hot`) y se atenúan las demás (`path.dim`), y las tablas conectadas quedan
  con el borde del acento. Al soltar un arrastre el foco vuelve a la tabla que
  queda debajo del puntero (`elementFromPoint`, no `:hover`). Tests:
  `dbSchemaUi.test.js` (desborde de las filas, nombres sin cortar, leyenda y hover
  con una relación ajena que sí se atenúa, en escritorio y móvil).

### Pendientes, por prioridad

- [x] **P0 · Partir `AGENTS.md`**: **hecho** en la 0.29.9. Medido el 2026-12-13:
  **12.255 bytes / 207 líneas** (venía de 103 KB y el runtime cortaba en 64 KiB).
  El detalle vive en `docs/*.md`, que se leen bajo demanda.
- [x] **P0 · Preview de HTML del workspace sin dev server**: **hecho** el
  2026-12-13. `POST /api/files/preview-inline` abre un id en memoria y el server
  sirve el archivo y sus assets relativos bajo `GET /api/preview/:id/*`
  (`lib/previewFiles.js`, vence a los 30 min), sin procs y con
  `Content-Security-Policy: sandbox` (origen opaco). El router ahora acepta un `*`
  final (`params.rest`). Tests: `server/test/previewInline.test.js`.
- [x] **P1 · Limpiar `%TEMP%` y que los tests limpien lo suyo**: **hecho** el
  2026-12-13 en `6c23ad2`. `pnpm test` pasa por `harness/scripts/test.mjs`, que
  apunta `TEMP`/`TMP`/`TMPDIR` a una carpeta por corrida y la borra al terminar en
  cualquier caso (`TAMNORA_KEEP_TEMP=1` la conserva para depurar); al arrancar se
  podan las corridas y los perfiles de navegador de más de 6 h, porque una corrida
  muerta de golpe no alcanza a limpiar la suya. Motivación: el 2026-12-13 había
  **2.779 carpetas `tamnora-*` con 3,8 GB** de `mkdtemp` que nadie borraba.
- [x] **P1 · Unificar el visor de archivos y el de artefactos**: **hecho** el
  2026-12-13. El de archivos usa las mismas pestañas (`#file-tabs`,
  `.viewer-tab` + `role="tab"`) y el de artefactos gana `editar` cuando el
  artefacto es un archivo (`openViewer({ file })`, que delega en el editor del
  visor de archivos). Test: `server/test/fileTabs.test.js`.
- [x] **P1 · Preview en vivo al editar** (html/svg/md): **hecho**. Al guardar, la
  vista previa abierta se refresca sin cerrar el modal (`tamnora:file-saved`; el
  HTML se reabre con un id nuevo, markdown/imagen se redibujan).
- [x] **P1 · Abrir cualquier archivo en el visor con pestañas**: **hecho**. El HTML
  ya no depende de un dev server (preview-inline) y el SVG tiene su pestaña de
  código además de la imagen.
- [x] **P2 · Artefactos multiarchivo** (html + css + js): **hecho** el 2026-12-14
  la parte de **ver**: `public/artifactBundle.js` junta los bloques `html`/`css`/`js`
  de un mensaje y el visor los abre como una página con **una pestaña por archivo**
  (`#viewer-files`) y la vista previa con el CSS aplicado (`bundlePreviewHtml`
  sanea el CSS y el HTML por separado, porque `sanitizeHtml` devuelve el `<body>` y
  un `<style>` al principio se perdería). El JS no se ejecuta: queda como archivo.
  **Falta** la persistencia del bundle como archivos del workspace (hoy el bundle
  vive en el mensaje). Tests: `server/test/artifactBundle.test.js`.
- [x] **P2 · Saneador DOM en vez de regex**: **hecho** el 2026-12-13.
  `public/sanitize.js` parsea con `DOMParser` y recorre el arbol (allowlist de
  elementos, `on*`, caracteres de control y URLs ejecutables), con una
  pre-limpieza textual porque Chrome reporta CSP al parsear un `on*=` inerte; el
  regex queda de fallback sin DOM (Node). El corpus de 21 payloads mXSS está en
  `test/artifactsSanitize.test.js` (conducta en iframe sin sandbox + inspección
  del árbol re-parseado). Dos bugs que encontró el corpus: el markup escondido como
  texto en `<style>`/`<title>` y el `onload` en la **raíz** del `<svg>`.
- [x] **P2 · Archivos de más de 200 KB**: **hecho**. `GET /api/files/content`
  los sirve **parciales** (`truncated: true`, primeros 200 KB) en vez de un 413;
  la consola lo dice y deshabilita editar/guardar (guardar escribiría el fragmento).
- [x] **P3 · Visor de código: buscar (`Ctrl+F`), wrap y permalinks de línea**:
  **hecho** el 2026-12-13. `public/codeView.js` se instala en los dos visores:
  **buscar** (Ctrl/Cmd+F dentro del modal, cuenta `n/m`, Enter/Shift+Enter
  navegan, la coincidencia se selecciona y se trae a la vista, Esc cierra solo el
  buscador), **ajustar** (envuelve y esconde el gutter, que ya no alinearía) y
  **permalinks de línea** (click en el número deja `#L12`; abrir con ese hash va a
  la línea; el visor de artefactos no escribe el hash). Tests:
  `test/codeView.test.js` (4, en navegador).
- [ ] **P3 · Deep links a un mensaje/artefacto** y **exportar** el artefacto a
  PNG/PDF o el bundle a zip.
- [x] **P3 · Diff lado a lado** en el modal de git: **hecho** el 2026-12-14.
  `public/diffView.js` parsea el diff unificado a filas enfrentadas (un `-` y su
  `+` en la misma fila, hueco rayado cuando falta la pareja) y el modal tiene dos
  pestañas: **lado a lado** y **unificado**. Las dos vistas se dibujan al abrir, así
  que alternar no vuelve a pedir el diff; en ≤820 px arranca unificado porque dos
  columnas no se leen. Tests: `server/test/gitDiffSides.test.js`.
- [ ] **P3 · Suite de navegador: reusar un Chrome por archivo** en vez de uno por
  captura (`withBrowser` lo levanta y lo mata en cada llamada) y probar 390/820/
  1280 px con `setDeviceMetricsOverride` sobre la misma carga. Medido el
  2026-12-14: un arranque cuesta **1,8 s**, hay **42 capturas** en 26 archivos y
  esos archivos suman **508 s** de los 954 s de la suite; 4 de ellos en paralelo
  escalan solo 1,6×. Es lo que falta para bajar la suite completa de ~5 min.
- [ ] **P3 · Partir `chat.js`** y `settings.js`: medido el 2026-12-14,
  `chat.js` 1.654 líneas (63,5 KB) y `settings.js` 2.066 (77,2 KB). El test
  del grafo de módulos (`consoleModules.test.js`) hace el refactor seguro.
- [x] **P3 · Tests del visor en móvil**: **hecho** el 2026-12-13.
  `test/viewerMobile.test.js` recorre 360 y 390 px con el visor de archivos (un
  `.js` de 30 líneas y un `.html` con sus dos pestañas) y el de artefactos:
  la página no desborda, el modal entra, cada botón visible entra y mide al menos
  28 px, y el buscador (abierto con Ctrl+F) queda usable.

## Limpieza

- [x] Temporales y basura del árbol de trabajo: `.tmp-ui-home/` (casa de pruebas con `app.json`), `.tmp-ui-shot/` (capturas y `shot.mjs`), `.tmp-obj.log`, `.playwright-mcp/` (snapshots y consolas de MCP) y la carpeta `-p/` que dejó un flag mal parseado.
  - Todos estaban ignorados por git: nada versionado que sacar (`git ls-files` filtrado por `.tmp`/`.bak`/`.orig`/`.log` no devuelve nada).
  - `.tamnora/` no se toca: es la casa del proyecto (`procs.json`, la base).
  - `website/website.zip` (1,1 MB): **decidido borrarlo** (2026-12-14); ya no estaba en el árbol, así que no hubo nada que sacar. `website/todoJDR_fondo.zip` es otro asset del sitio (1,2 MB, `*.zip` ignorado) y se conserva.
- [x] Limpieza 2026-12-14: las capturas de verificación de esta sesión
  (`capturas/dbschema-modal.png` y `capturas/dbschema-modal-max.png`, ignoradas
  por git) y el `website/website.zip` de arriba. Nada versionado que sacar.
- [x] Limpieza 2026-12-12: `console.log('` (archivo vacío de un comando mal
  escrito), `funciones-preview.png` (captura de prueba en la raíz),
  `tmp-server.log` (log viejo del puerto ocupado 4599) y las capturas de
  verificación `capturas/visor-*.png`. `para_uso_temporal/` y `.playwright-mcp/`
  no se tocan: son del usuario y del MCP de Playwright, respectivamente.

## Release

- [x] `CHANGELOG.md` con la sección `[No publicado]` (agente por objetivo, consola, CLI, sitio y arreglos), lista para que `npm run release` la promueva.
- [x] `pnpm lint` en verde y `pnpm test`: 621 tests, 618 pass, 0 fail, 3 skipped (los canary de red, que piden `TAMNORA_LIVE=1`).
- [x] Publicar: `npm run release -- minor` → **v0.29.0 publicada** en npm con el tag `latest`, tag `v0.29.0` pusheado. El `prepublishOnly` falló una vez por el test intermitente del objetivo y publicó al reintentar.
- [x] Arreglar ese test intermitente (`objectiveUi.test.js`): esperaba 600 + 400 ms fijos a que la consola booteara.
  - Causa real: `loadModes()` llena el `<select id="mode">` y **después** hace otro fetch y vuelve a fijar el valor de `settings`, así que podía pisar el cambio a Autónomo (el test veía el `<select>` en `agent`).
  - Ahora espera condiciones con tope y, como la carga del boot termina en paralelo, el cambio de modo se reintenta hasta que el chip aparece. El mensaje de fallo dice si se agotó la espera y en qué modo quedó el `<select>`.
  - Verificado con **6 corridas en paralelo** (6 Chromes y 6 servers a la vez): antes fallaba 1 de 4, ahora 6 de 6 en verde. Y con una **mutación a propósito** en `renderModePill` el test sigue fallando, así que no quedó vacuo.
  - `pnpm lint` en verde y suite completa en verde (621 tests, 618 pass, 0 fail, 3 skipped).
- [x] Verificado en el registro npm: `latest` = **0.29.0**, con `gitHead bc69387` (el commit `chore(release): v0.29.0`) y el mismo shasum del publish. O sea que la release publicada sí es este árbol, y **no** incluye el arreglo del test (quedó sin commitear después).

### 0.30.3 (2026-12-14)

- [x] Publicada `@danieltmn/tamnora@0.30.3` con el dist-tag `latest`, tag `v0.30.3` en origin y `origin/main` = `386ac2c` (el `gitHead` que reporta el registro). Entra: el esquema de la base en modal + la tarjeta en el chat (`83f29bd`), los botones de icono y el PDF A4 del visor, y el arranque automático que levanta el bridge.
- [x] El `npm publish` se cayó una vez en su `prepublishOnly` por el test intermitente del canvas: la 1ª suite había pasado (845/845) y ya estaban el commit `chore(release): v0.30.3` y el tag pusheados. Se arregló el test (`386ac2c`), se movió el tag a ese commit (borrar y recrear el remoto) y se repitió solo el `npm publish`. Como no se había publicado nada, se reusó la versión 0.30.3 (no hizo falta 0.30.4).
- [x] Suite en la corrida del publish: 848 tests, 845 pass, 0 fail, 3 skipped (los canary de red).
- [ ] **Para la próxima**: un flake en la suite hace fallar la release **después** de pushear el commit y el tag; el arreglo es mover el tag y repetir solo el publish.
