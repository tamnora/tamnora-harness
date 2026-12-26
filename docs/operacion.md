# Operacion: persistencia, release y mantenimiento

> Movido de `AGENTS.md`. Estado persistido, mantenimiento de la base y ciclo de release.

## Release y mantenimiento

- **Version nueva en la consola**: `GET /api/update` (cacheado 10 min, lee el
  registro npm con `fetch`, sin depender de `npm` en el PATH) y un banner
  `#update-banner` con boton **actualizar** y "mas tarde" (descartable por
  version; solo aparece si npm tiene una version **mas nueva**). Un click en la
  version del topbar fuerza el chequeo (`?force=1`) y avisa por toast si estas al
  dia. `POST /api/update` es privilegiado: **solo loopback**
  (`requireLocal`); lanza `harness/scripts/self-update.mjs` detached, responde y
  se apaga (`ctx.shutdown`). El script espera la muerte del server (en Windows
  libera los archivos), corre `npm i -g`, y lo relanza con el codigo nuevo; la
  consola hace poll de `/api/health` hasta que vuelve y recarga. Es la causa
  tipica de "actualizo pero sigue igual": el server no se reiniciaba.
- `core/src/version.js` expone `compareVersions`/`fetchLatestVersion`/
  `packageRoot`; los usan el server y el CLI (que ya no depende de `npm view`).
- `tamnora update [--check|--yes] [--no-restart]`: compara con npm e instala la
  ultima version. **Detiene el server gestionado antes de instalar** (Windows
  bloquea los archivos) y lo reinicia; avisa si `npm root -g` no coincide con la
  copia en uso (drift entre instalaciones).
- `tamnora autostart install|remove|status`: arranque automatico del server **y
  del acceso remoto** (acceso directo + `.vbs` en Windows, LaunchAgent en macOS,
  systemd user en Linux). `status` dice si esta instalado y donde, y si el bridge
  quedo incluido. El bridge se agrega solo si el acceso remoto esta habilitado
  (`app.json` -> `tunnel.provider`, distinto de `none`): en Windows es una segunda
  linea `sh.Run` del mismo `.vbs` (`tamnora bridge --start`), y en macOS/Linux una
  entrada aparte (`net.tamnora.bridge.plist` / `tamnora-bridge.service`) que corre
  `bridge --stream` (con `RestartSec=30`, para no reintentar en bucle si Tailscale
  todavia no esta conectado en el boot). `remove` (y `tamnora uninstall`) borra las
  dos. Ojo: una instalacion anterior al cambio no se actualiza sola; hay que
  reinstalar (`tamnora autostart install` o `/inicio-automatico`).
- **Android (Termux)**: no hay systemd. `autostart install` escribe
  `~/.termux/boot/tamnora.sh` (`termux-wake-lock` + `server --stream`, chmod 700),
  que es lo que corre el complemento **Termux:Boot** al iniciar el dispositivo; el
  bridge no tiene entrada porque en Android no hay `tailscale serve`.
- `tamnora uninstall [--yes] [--purge] [--keep-server]`: deshace lo instalado.
  Detiene el server y quita el arranque automatico; **no** borra la casa (tiene el
  historial y las API keys) salvo `--purge`, y **no** corre `npm uninstall -g` por su
  cuenta: imprime el comando. Sin `--yes` solo muestra que haria.
- Release (solo el dueno): `npm run release -- <patch|minor|major|prerelease|X.Y.Z>`
  (`scripts/release.mjs`). Actualiza `package.json` + `CHANGELOG.md`, commitea
  `chore(release): vX.Y.Z`, taggea, hace push y publica en npm. `--dry-run`,
  `--tag`, `--notes`, `--preid`, `--yes`, `--skip-tests`, `--no-push`.
- **`pnpm test` y el temporal** (`harness/scripts/test.mjs`): la corrida apunta
  `tmpdir()` (`TEMP`/`TMP`/`TMPDIR`) a **una** carpeta propia y la borra al
  terminar. Antes cada `mkdtemp` de los tests quedaba para siempre: el 2026-12-13
  había 2.779 carpetas `tamnora-*` y 3,8 GB en `%TEMP%`. `TAMNORA_KEEP_TEMP=1`
  conserva la carpeta e imprime la ruta (para mirar la base de un test que falló);
  al arrancar se podan las corridas y los perfiles de navegador de más de 6 h.
- **Cuelgues: cada test tiene tope** (`--test-timeout=120000` en `test.mjs`, y el
  mismo en `core/package.json`). La mayoria de los tests de navegador no declara
  `timeout` propio; si Chrome no contestaba, el test no terminaba nunca y la suite
  quedaba trabada. Ahora se corta a los 120 s (`cancelled` + exit 1); el `timeout`
  que declare cada test sigue mandando. Del lado del navegador,
  `CdpConnection.send` (`core/src/browser/index.js`) rechaza el pedido a los 30 s
  en vez de esperar para siempre, asi el fallo dice que paso; y `captureScreenshot`
  ya no se traga el error del `preScript` (antes `.catch(() => null)` lo convertia
  en `preScriptResult: null` y el test fallaba con "el script no devolvio
  resultado").
- **Atajo sin navegador** (`TAMNORA_TEST_SIN_NAVEGADOR=1 pnpm test`): saltea los 26
  archivos que abren Chrome (la mitad del tiempo de la suite). El gate vive en
  `server/test/helpers.js` (`HAY_NAVEGADOR` / `SIN_NAVEGADOR`); `pnpm test` a secas
  y la release los corren siempre.

## Estado y persistencia

- Estado en la base global de la casa (SQLite), fuera del repo.
- No introducir librerias de estado global.
- **Los resultados de tools se recortan al guardar** (`capToolContent` en
  `storage/sqlite.js`): un `read`/`bash` verboso guardaba el volcado entero para
  siempre y era lo que mas pesaba al reabrir una sesion. Se conservan los primeros
  `MAX_TOOL_CONTENT_CHARS` (32 KB) y el resto queda marcado con el total, asi el
  modelo sabe que hay un corte. El texto del usuario y del asistente **no** se toca.
- **Historial paginado en la consola**: `getMessagesPage` ordena por `rowid` (no por
  `created_at`, que empata dentro de un mismo lote) y devuelve `hasMore` +
  `oldestCursor`. La consola pide la ultima pagina y el resto con *cargar
  mensajes anteriores*. Los canales y el agente siguen usando `getMessages` completo.
- **Origen del mensaje** (`messages.channel`): `console` | `telegram` | `cli` |
  `scheduler`, escrito por `buildUserMessage(input, images, channel)` y por los
  puntos que persisten (`routes/chat.js`, `telegram/run.js`, `scheduler.js`,
  `cli/src/lib/runtime.js`). La consola muestra un chip con el origen sólo cuando
  **no** es `console` (`channelLabel` en `public/chatFormat.js`). El historial
  viejo queda en `NULL` y sin chip: deducirlo de los vínculos `telegram:*` sería
  mentir, porque el chat cambia de sesión.
- **Mantenimiento de la base** (`tamnora db`): `--stats` (tamaño, páginas libres,
  sesiones/mensajes/eventos/subagentes), `--vacuum` (compacta; se niega si el server
  corre) y `--prune-days <n>` para borrar sesiones sin actividad, que **cuenta sin
  borrar** salvo `--yes`. `deleteSession` borra también `session_events` y `agents`:
  antes quedaban huérfanos y la base no bajaba nunca. Medido en una casa real:
  127 MB con **0 páginas libres**, o sea que `VACUUM` no recupera nada — lo que
  ocupa es historial (10 sesiones eran el 46%).
- **Export/import de configuracion** (`tamnora config`): `core/src/config/portable.js`
  arma un JSON con `app.json` + proveedores + ajustes (`exportConfig`) y lo aplica
  sobre otra instalacion (`importConfig`). Los secretos (API keys, `user`,
  `authSecret`, token de Telegram) se **enmascaran** (`MASKED`) salvo `--with-secrets`;
  al importar, los enmascarados se **saltan** y se conserva lo existente. No incluye
  sesiones/historial, MCP servers ni tareas programadas. `tamnora config path` muestra
  donde vive la casa. Aplica con el server detenido (lo frena el comando).
