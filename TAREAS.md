# TAREAS

## Pendientes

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

- [ ] **Llamar subagentes desde el chat por nombre** (`@luke`).
  - Hoy se delegan sólo con la tool `task({ agent: "<id>", prompt })`; el modelo decide. La idea es que un `@luke ...` en el mensaje del usuario fuerce la delegación a ese subagente.
  - Punto de entrada: el parseo del mensaje en `routes/chat.js` (y el equivalente en `telegram/run.js`), o una mención resuelta antes de armar los mensajes. Los ids válidos están en el registro de subagentes (`core/src/agents/`), filtrado por `disabledAgents`.
  - Ojo: `clampMode` en `server/src/lib/tasks.js` no deja que un subagente amplíe el modo del padre; una mención explícita no debe saltear esa regla.
  - Falta definir si `@id` reemplaza el turno (sólo ese subagente responde) o si sólo agrega una instrucción al agente principal.

- [ ] **Comando `/autoskill`** para instalar/consultar skills desde <https://autoskills.sh/>.
  - Ya existe `search_skills` / `install_skill` (busca en GitHub: `skills.sh` no es scrapeable porque pide OIDC) y el import por `ref`/URL en `skills/remote.js`.
  - Revisar si autoskills.sh expone API o sólo HTML; si es HTML, evaluar si se puede resolver igual que GitHub o si conviene pedirle al usuario el `owner/repo`.
  - El comando vive en `public/commands.js` (consola) y en `telegram/commands.js`; la instalación tiene que seguir pidiendo permiso (`ask`).

- [ ] **Iniciar con Windows** (arranque automático).
  - Verificar primero si `tamnora autostart install|remove` ya lo cubre en Windows (acceso directo + VBS en `cli/src/commands/autostart.js`). Si ya está, lo que falta es documentarlo y probarlo en una sesión real de Windows, no reimplementarlo.
  - A definir: si arranca la consola sola o sólo el daemon, y cómo se comporta con la sesión bloqueada.

- [ ] **`tamnora uninstall`**.
  - No existe: hay `update` y `autostart remove`, pero nada que desarme la instalación.
  - Alcance a definir: quitar el arranque automático, detener el daemon (`killPid` en `cli/src/lib/daemon.js`), borrar la casa (`TAMNORA_HOME` con `app.json`, `tamnora.db`, `logs/`, `checkpoints/`) y opcionalmente `npm uninstall -g`.
  - Decisión de producto: la casa tiene el historial y las API keys, así que el default debería ser **no** borrarla y pedir confirmación explícita (mismo criterio que `showConfirm`).

## Limpieza

- [x] Temporales y basura del árbol de trabajo: `.tmp-ui-home/` (casa de pruebas con `app.json`), `.tmp-ui-shot/` (capturas y `shot.mjs`), `.tmp-obj.log`, `.playwright-mcp/` (snapshots y consolas de MCP) y la carpeta `-p/` que dejó un flag mal parseado.
  - Todos estaban ignorados por git: nada versionado que sacar (`git ls-files` filtrado por `.tmp`/`.bak`/`.orig`/`.log` no devuelve nada).
  - `.tamnora/` no se toca: es la casa del proyecto (`procs.json`, la base).
  - `website/website.zip` (1,1 MB) queda a la espera de decisión: no está trackeado (`*.zip` ignorado), pero puede ser un export que convenga conservar.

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
