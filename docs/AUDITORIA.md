# Auditoría 360 — Tamnora Harness

- **Fecha:** 2026-10-18
- **Alcance:** `harness/packages/{core,cli,server}` (no incluye `website/`)
- **Versión auditada:** `0.21.1` (`package.json`), commit `6403aa3`
- **Método:** análisis estático dirigido + verificación manual de cada hallazgo en código. Sin cambios de código ni ejecución destructiva.
- **Naturaleza:** informe de diagnóstico. Los parches sugeridos son propuestas, no se aplicaron.
- **Nota (2026-11-04):** documento histórico de la 0.21.1. Algunas features que
  menciona (p. ej. el eval y el asesor) ya no existen en 0.26.
- **Nota (2026-11-13):** desde esta fecha, **BUG-02** (cierre de la base con runs
  en vuelo) está corregido: `runs.cancelAll()` devuelve las promesas de los runs
  y el cierre del server los espera antes de cerrar la base. El trabajo de
  autonomía ([`docs/autonomia.md`](autonomia.md)) también acotó la superficie de
  `install_*`: lo que instala el agente pasa por permisos configurables desde la
  consola y queda acotado a un alcance (global o proyecto).

---

## 1. Resumen ejecutivo

El harness está **bien arquitecturado y con defensas deliberadas** (CSRF por header, cookie `HttpOnly`/`SameSite`, lockout, guard de `bash` no desactivable, `scrubEnv`, confinamiento de rutas, MCP con env confinado y resultados redactados, secretos nunca devueltos completos, sin CORS abierto, cero dependencias runtime). Los tres problemas de mayor severidad no son de "código descuidado" sino de **superficie confiada**: el agente (y un repo abierto) se trata como confiable, y ahí aparecen SSRF, ejecución de código al abrir un proyecto e inyección de shell.

### Hallazgos por severidad

| ID | Sev. | Área | Título | Ubicación |
|---|---|---|---|---|
| SEC-01 | **Crítico** | SSRF | `fetch_url` sigue redirects sin revalidar host (evade `isBlockedHost`) | `core/src/tools/executors.js:122,127` |
| SEC-02 | **Crítico** | Code exec | Hooks y plugins `.tamnora/*.mjs` se `import()`an al arrancar el server | `server/src/server.js:258`; `core/src/hooks/index.js:34`; `core/src/plugins/index.js:28` |
| BUG-01 | **Alto** | Concurrencia | `runs.start()` ignorado: dos `interrupt` concurrentes montan dos runs sobre la misma sesión | `server/src/routes/chat.js:195`; `runManager.js:79,88` |
| SEC-03 | **Alto** | Inyección | `procs.start`: args del cuerpo por `shell:true` en Windows; la ruta solo exige local si no hay auth | `server/src/lib/procs.js:52`; `routes/procs.js:19,27` |
| SEC-04 | **Alto** | SSRF/exfil | `screenshot`/`console_errors` navegan a cualquier URL (incluye loopback interno) sin guarda de host | `core/src/browser/index.js:212` |
| BUG-02 | **Alto** | Datos | Apagado cierra la DB a los 50 ms con runs abortados aún emitiendo | `server/src/server.js:413-437` |
| SEC-05 | **Medio-Alto** | Superficie | Hooks/plugins + `task`/`eval`/`install_*`: ejecutan código o comandos con el usuario confiando en contenido no confiable | varios |
| BUG-03 | **Medio** | Procesos | `bashTool` mata el shell, no el árbol; `runGit` sin abort ni timeout | `core/src/tools/executors.js:339,345,359` |
| BUG-04 | **Medio** | Storage | `addMessages` sin transacción; DB global sin `PRAGMA busy_timeout` | `core/src/storage/sqlite.js:141,325` |
| BUG-05 | **Medio** | Recursos | `CdpConnection.send` nunca rechaza `pending` al cerrar/errar → awaits colgados | `core/src/browser/index.js:139,152` |
| BUG-06 | **Medio** | Orden | Mensajes de subagentes quedan antes del `tool_call` que los originó | `server/src/lib/tasks.js:115-118`; `sqlite.js:331` |
| BUG-07 | **Medio** | UX/recursos | `closeTab` no aborta el controller del run → streams vivos | `server/public/app.js:2322-2350` |
| SEC-06 | **Medio** | Auth | Comparación de usuario no constante (timing) + `scryptSync` bloquea el event loop | `routes/auth.js:40`; `core/src/config/identity.js:11,20` |
| SEC-07 | **Medio** | Headers | Sin cabeceras de seguridad (CSP, `X-Content-Type-Options`, `X-Frame-Options`, HSTS) | `server/src/lib/http.js`; `static.js` |
| SEC-08 | **Medio** | SSRF/credenciales | `baseUrl` de proveedor custom sin validar recibe la API key como `Bearer` | `routes/providers.js`; `core/src/providers/utils.js` |
| BUG-08 | **Bajo-Medio** | Rendimiento | Replay SSE truncado a 5000 eventos sin aviso | `core/src/storage/sqlite.js:393` |
| BUG-09 | **Bajo-Medio** | Robustez | `getSessionEvents`/`getMessages` sin desempate por `rowid` → orden no determinista | `sqlite.js:331,395` |
| BUG-10 | **Bajo** | Dead code | `asked` Set en `chat.js` se escribe y nunca se lee | `server/src/routes/chat.js:201,226,230` |
| QUAL-01 | **Alto (deuda)** | God module | `public/app.js` 6687 líneas sin tests | `server/public/app.js` |
| QUAL-02 | **Medio (deuda)** | Cobertura | 14 comandos del CLI sin tests; `tui/app.js` sin tests | `cli/src/commands/*` |
| QUAL-03 | **Medio (deuda)** | Errores | Errores silenciados (`loadInstructions`, reglas, scheduler, MCP, UI) | varios |
| QUAL-04 | **Bajo (deuda)** | Migraciones | Sin `user_version`; `migrate` solo cubre columnas de `messages` | `sqlite.js:147` |

---

## 2. Contexto y superficie

- **Tres paquetes siblings** a la misma profundidad (`core`, `cli`, `server`), más `website/` (estático, fuera de alcance). `cli`/`server` alcanzan a `core` por rutas relativas (`../../../core/src/index.js`).
- **~278 archivos versionados**, **0 dependencias runtime**, solo devDeps (`eslint`, `globals`, `@eslint/js`). Coherente con la convención "solo módulos de Node".
- **399 casos** de test (`node:test`): core **182**, server **193**, cli **24**.
- **CI** (`.github/workflows/ci.yml`): matriz 3 SO × Node 22/24, corre `pnpm lint` + `pnpm test`. **Sin coverage, sin typecheck** (no hay TS).
- **Casa global** (`config/home.js`): SQLite + `app.json` fuera del repo; `.gitignore` cubre `.tamnora/`, `*.db`, `.env*`, `.npmrc`, `tamnora.json`.
- **Modelo de amenaza implícito:** herramienta local mono-usuario, expuesta vía túnel tailscale/TELEGRAM. Los guards "solo loopback" son la frontera principal hacia lo remoto.

---

## 3. Seguridad

### SEC-01 · Crítico · SSRF en `fetch_url`
`core/src/tools/executors.js:38-53`, `:114-135`

`isBlockedHost` valida **solo la URL inicial**; el `fetch` usa `redirect: 'follow'` (`:127`). Un host público que responda `302 → http://127.0.0.1:4517/...` o `→ http://169.254.169.254/...` esquiva por completo la guarda. Además la lista negra (`:38-53`) es incompleta:
- No cubre IPv4-mapped IPv6 (`::ffff:127.0.0.1`, `::ffff:10.0.0.1`).
- No cubre rangos IPv6 internos (`fc00::/7`, `fe80::/10`).
- Es lista negra, no allowlist, y no hay protección anti DNS-rebinding (validar host, resolver, conectar a IP distinta).

`fetch_url` es **`allow` por defecto** (`permissions.js:15`). Impacto: la tool puede leer servicios internos (la propia consola en `127.0.0.1:4517` sin sesión, metadata cloud, otros servicios del host) y devolver el contenido al modelo.

**Recomendación:** `redirect: 'manual'` y revalidar `isBlockedHost` en cada salto (con tope, p. ej. 5); normalizar IPv4-mapped y usar `net.isIP`/`dns.lookup` para validar la IP resuelta; mover a lista blanca o al menos cubrir todos los rangos privados/loopback/link-local; validar también `target.hostname` sin `[...]`.

### SEC-02 · Crítico · Ejecución de código al abrir un proyecto
`server/src/server.js:258-261`, `core/src/hooks/index.js:34`, `core/src/plugins/index.js:28`

Al arrancar, el server carga `.tamnora/hooks/*.mjs` y `.tamnora/plugins/*.mjs` con `import()` dinámico **sin ninguna confirmación**. "Opt-in por presencia" significa que **un repositorio con esos archivos ejecuta código Node con los privilegios del server** en cuanto se selecciona como `cwd` (o se arranca el server con ese cwd). Un repo de terceros clonado y abierto es código de ejecución inmediata. El `catch` que ignora módulos rotos (`hooks/index.js:37`, `plugins/index.js:31`) no mitiga nada: el módulo ya se evaluó.

Esto es más grave que la ejecución por tools porque **no pasa por el sistema de permisos** y ocurre antes de cualquier turno.

**Recomendación:** cargar hooks/plugins **de forma perezosa y explícita** (al primer uso, tras confirmación del usuario), o exigir una allowlist en `tamnora.json`/settings con hash del archivo; nunca auto-importar por mera presencia en el `cwd` de una sesión. Documentar el riesgo en `SECURITY.md`.

### SEC-03 · Alto · Inyección de comandos en `procs.start`
`server/src/lib/procs.js:52-58`, `server/src/routes/procs.js:18-32`

La allowlist (`:39-44`) restringe el **binario** (`npm`, `node`, ...), pero `args` viene del cuerpo de la request sin escapar y, en Windows, se lanza con `shell: true` (`:56`). `args: ["run", "x & calc"]` ejecuta `calc`. Peor: la guarda `requireLocal` solo se aplica **si `authEnabled` es falso** (`routes/procs.js:19`), así que un cliente **remoto autenticado por el túnel** puede iniciar procesos con args arbitrarios.

**Recomendación:** no usar `shell:true` para args de usuario (usar el bin resolviendo `.cmd`/`.exe` explícitamente); o validar/allowlistear args por proc definido en `.tamnora/procs.json`/`tamnora.json`. Endurecer la guarda: exigir local o un permiso explícito del usuario para `procs.start` remoto.

### SEC-04 · Alto · `screenshot`/`console_errors` sin guarda de host
`core/src/browser/index.js:212` (`Page.navigate`)

Estas tools navegan con Chrome headless a **cualquier URL** sin `isBlockedHost`. El modelo puede abrir `http://127.0.0.1:<puerto>` (servicios internos, la propia consola) y devolver el DOM/consola. Permiso default `allow` (`permissions.js:17-18`). Mismo problema de redirects que SEC-01 (el navegador sigue redirecciones).

**Recomendación:** aplicar la misma validación de host (y política de redirects) que `fetch_url`, antes de `Page.navigate` y tras cada navegación.

### SEC-05 · Medio-Alto · Superficie de ejecución confiada
- `eval` scorer `script` (`core/src/eval/scorers.js:84`) corre `command` del dataset con `shell:true` → el dataset es código.
- `install_mcp`/`install_skill`/`remove_mcp` (`server/lib/agentTools.js`) escriben config/MCP tras permiso `ask`, pero un `ask` auto-aprobado (modo / `--yes` / `Permitir todo`) instala y ejecuta servidores de terceros.
- `task` delega en subagentes cuyo resumen vuelve al contexto del principal.

**Recomendación:** tratar datasets de eval y definiciones de MCP como entrada privilegiada; nunca auto-aprobar `install_*`/`script` con `--yes`; documentarlo.

### SEC-06 · Medio · Timing de login y `scryptSync` bloqueante
`server/src/routes/auth.js:40`, `core/src/config/identity.js:11,20`

La comparación `name.toLowerCase() === user.name.toLowerCase() && verifyPassword(...)` **corta en falso** si el usuario no coincide, antes de la verificación scrypt → diferencia de tiempo que permite enumerar el usuario válido. Además `hashPassword`/`verifyPassword` usan `scryptSync` dentro del handler HTTP → cada intento bloquea el event loop (DoS trivial vía el endpoint público de login). El lockout (5/15 min, `auth.js`) mitiga fuerza bruta pero no el timing ni el bloqueo.

**Recomendación:** usar `scrypt` asíncrono (`promisify`) y comparar ambas ramas con trabajo constante (ejecutar `verifyPassword` contra un hash dummy si el usuario no coincide). Mantener el lockout.

### SEC-07 · Medio · Sin cabeceras de seguridad HTTP
`server/src/lib/http.js`, `server/src/static.js`

No se emite `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options`/`frame-ancestors`, `Referrer-Policy` ni HSTS. La consola renderiza Markdown del modelo y contenido de la web: sin CSP, un XSS/inyección de HTML tiene impacto pleno; sin `X-Frame-Options` hay clickjacking.

**Recomendación:** un middleware que setee `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY` (o CSP `frame-ancestors 'none'`), una CSP razonable para la consola y HSTS cuando `isSecure`.

### SEC-08 · Medio · `baseUrl` de proveedor sin validar recibe la API key
`server/src/routes/providers.js` (`baseUrl`), `core/src/providers/utils.js:7-9`, `server/lib/transcribe.js:39`

Un `baseUrl` arbitrario se persiste sin validación y los requests envían `Authorization: Bearer <apiKey>`. Con acceso a settings (local o sesión), se puede apuntar a un host propio/interno y exfiltrar la clave; `POST /api/providers/:id/test` fuerza el fetch sin más fricción.

**Recomendación:** validar `baseUrl` (https, no loopback/privado salvo opt-in explícito), advertir al cambiar el host, y no reenviar la key a un host que no coincida con el configurado.

### Notas de diseño correcto (no son riesgos)
- CSRF por header `x-csrf` con comparación constante (`auth.js:115-123`); cookie firmada HMAC, `HttpOnly`, `SameSite=Lax`, `Secure` condicional.
- Lockout por `remoteAddress|usuario`, ignora `X-Forwarded-For` a propósito, Map acotado.
- `bashGuard`/`scrubEnv` **no se pueden desactivar** por policy ni `--yes`; `evaluatePermission` toma el máximo rango.
- `resolveInRoot`/`isInside`/`static.js:32` cubren traversal léxico; `loadProjectProcs` descarta `dir` fuera de la raíz.
- MCP stdio con entorno baseline confinado por defecto (`inheritEnv:false`), resultados redactados (`redactSecrets`), `maskEnv`/`apiKeyHint` enmascaran secretos.
- Sin CORS abierto; sin `eval`/`new Function` en `packages/**`.
- `redactSecrets`/`maskSecret` cubren tokens (`sk-`, `npm_`, `ghp_`, `AKIA`, PEM, ...).

---

## 4. Correctitud y concurrencia

### BUG-01 · Alto · Carrera de arranque de runs
`server/src/routes/chat.js:181-196`, `server/src/lib/runManager.js:78-95`

`start()` devuelve `null` si ya hay un run (`:79`, documentado), pero `chat.js:195` **ignora el retorno**. Con dos `POST /api/chat` `interrupt:true` concurrentes: ambos pasan el `isActive` (`:181`), ambos `cancel` + `waitForIdle` (`:188-191`), y ambos arrancan su bucle sobre la misma sesión (doble `clearSessionEvents`, doble `finish`, doble escritura de historial). `finish()` además **no valida identidad**: un `finally` tardío borra el run activo y anuncia `run_end`/`settleIdle` antes de tiempo.

**Recomendación:** en `chat.js`, capturar `const run = ctx.runs.start(sessionId)` y si es `null` devolver `409`; hacer `finish(sessionId, run)` que solo cierre si `runs.get(sessionId) === run`.

### BUG-02 · Alto · Cierre de DB con runs en vuelo
`server/src/server.js:413-437`

`close()` llama `runs.cancelAll()`, destruye sockets, espera el `server.close`, duerme **50 ms** (`:432`) y `store.close()`. Un run abortado resuelve en otro tick y `emit`→`persist` puede escribir sobre la DB ya cerrada (`runManager.js:23-36`), lanzando excepción dentro del IIFE de fondo del chat.

**Recomendación:** esperar a que no queden runs activos (`waitForIdle` de todas las sesiones o un `Promise.all`) antes de `store.close()`; proteger `persist` con un flag `closed`.

### BUG-03 · Medio · Fugas de procesos
`core/src/tools/executors.js:305-357, 359-387`

`bashTool` lanza con `shell:true` (`:318`) y en abort/timeout hace `child.kill('SIGKILL')` (`:339,345`) → **no mata el árbol de nietos** en Windows. Contraste: `procs`/browser usan `killPidTree`/`taskkill /T`. `runGit` (`:359`) no acepta `signal` ni timeout → un `git` colgado no se cancela y filtra el proceso.

**Recomendación:** usar `killPidTree(child.pid)` (ya disponible en core) en abort/timeout; añadir `signal` y timeout a `runGit`.

### BUG-04 · Medio · Storage sin transacción ni `busy_timeout`
`core/src/storage/sqlite.js:141-142, 325-327`

`openDatabase` no setea `PRAGMA busy_timeout` (default 0). La DB es **global** y varios procesos (CLI + server + daemon) escriben → `SQLITE_BUSY` espurio. `addMessages` inserta en loop sin transacción; `deleteSession`/`deleteSessionsByCwd` hacen múltiples statements sin transacción → estado parcial ante crash.

**Recomendación:** `PRAGMA busy_timeout = 5000`; envolver inserciones/borrados multi-statement en `BEGIN`/`COMMIT`.

### BUG-05 · Medio · CDP `pending` colgado
`core/src/browser/index.js:139-158`

`CdpConnection.send` guarda `{resolve,reject}` en `pending` pero `close()` (`:152`) y el `error` del WS no rechazan los pendientes, y no hay timeout por request → awaits colgados y `pending` con fugas si el navegador muere. `openPage` (`:204-213`) deja el listener `off` sin llamar si gana el timeout.

**Recomendación:** rechazar `pending` en `close`/`error`; timeout por `send`; ejecutar `off()` en `finally` del `Promise.race`.

### BUG-06 · Medio · Orden de mensajes de subagentes
`server/src/lib/tasks.js:115-118`, `core/src/storage/sqlite.js:329-346`

El subagente inserta mensajes en la **misma** sesión durante el run, pero el run principal recién persiste al final (`chat.js:~378`). `getMessages` ordena por `created_at` ASC sin desempate → al recargar, los mensajes del subagente quedan **antes** del `tool_call` que los originó, dejando el historial fuera de orden para el siguiente turno.

**Recomendación:** persistir el turno principal antes de los del subagente, o añadir una columna de secuencia/turno y ordenar por ella; desempatar por `rowid`.

### BUG-07 · Medio · `closeTab` no aborta el run
`server/public/app.js:2322-2350`

Cerrar una pestaña no aborta `controllers.get(id)`: el `followRunSession`/SSE sigue consumiendo hasta que el run termine.

**Recomendación:** en `closeTab`, `controllers.get(id)?.abort()` y limpiar del `Map`.

### BUG-08 · Bajo-Medio · Replay SSE truncado
`core/src/storage/sqlite.js:393`

`getSessionEvents` tiene `limit: 5000` por defecto; un turno muy largo se replaya truncado **en silencio**, y `?from=` del cliente puede quedar detrás del buffer. **Recomendación:** paginar hasta agotar, o límite configurable con aviso.

### BUG-09 · Bajo-Medio · Orden no determinista
`core/src/storage/sqlite.js:331, 395`

`ORDER BY created_at ASC` (ms) sin desempate por `id`/`rowid`; timestamps iguales → orden no determinista. **Recomendación:** `ORDER BY created_at ASC, rowid ASC`.

### BUG-10 · Bajo · Código muerto
`server/src/routes/chat.js:201, 226, 230` — el `Set` `asked` se escribe (`add`/`delete`) y **nunca se lee**. Eliminar. (Además `askMeta`/`ctx.runs.emit` de permisos viven en `approvals`; verificar que no sea un residuo de un refactor.)

### Otras observaciones verificadas
- `runAgent` correcto en cancelación entre tools (rellena `tool_calls` pendientes), `dispose` del stall en `finally`, wrap-up con `wrappedUp`.
- `readOpenAISSE` **no valida `response.ok`**: un 4xx/5xx con body JSON puede terminar como "respuesta vacía" enmascarando el status HTTP.
- `scheduler.tick` es secuencial (`await fire`): un schedule `agent` largo bloquea a los demás.
- `checkpoints` read-modify-write no atómico (`writeFile`): un crash pierde el manifest completo.

---

## 5. Manejo de errores y fugas

### QUAL-03 · Errores silenciados
- `core/src/config/index.js:67-76`: `loadInstructions` devuelve `''` si falta el archivo, **sin log** (ya advertido en `AGENTS.md`; mover el cwd rompe instrucciones en silencio).
- `server/lib/prompt.js:49` / `server/lib/rules.js:24`: `.catch(() => [])` oculta fallos de reglas.
- `server.js:145`: `mcpPromise.catch(() => null)` traga el fallo de MCP.
- `scheduler.js:181,192`: catch vacíos.
- `server/lib/agentRun.js:50-52`: `combineLifecycle` traga errores de hooks/checkpointer/reglas.
- `public/app.js`: decenas de `.catch(() => null)` en cargas de panel (un fallo de red se ve igual que "vacío").

**Recomendación:** log mínimo (a stderr/`warning`) en las rutas de core/server; dejar los `.catch` silenciosos solo en UI y con señal visual de error cuando aplique.

### Fugas de recursos
- `bashTool`/`runGit` (ver BUG-03).
- `CdpConnection` (ver BUG-05).
- `public/app.js:7208`: `setInterval(sendPresence, 30000)` sin `clearInterval` (aceptable: vive con la página).
- Correctos: `mcp/stdio.js` (cierra stdin/kill y remueve listener abort), `ttp/edge.js` (clearTimeout en todas las salidas), `tunnel.js` (killTree en timeout), `http.js openSse` (heartbeat limpiado en `close` y `req.close`).

---

## 6. Rendimiento

- **Contexto:** `trimContext` recorta sobre copia y `fingerprints` en `runAgent` crece sin tope (con `maxRounds=0`, memoria no acotada — menor).
- **Polling:** `reconcile.pollDelayMs` adapta 5/10/25 s (permiso/run/idle) — correcto por diseño.
- **`getSessionEvents`** con `limit` fijo (BUG-08) y **`getMessages`** completo por turno (sin paginación) — puede crecer con sesiones largas.
- **`scheduler.tick` secuencial** (arriba).
- **SQLite:** WAL activo; sin `busy_timeout` (BUG-04).

---

## 7. Calidad y deuda técnica

### QUAL-01 · `public/app.js` (6687 líneas, sin tests)
Es ~9× el siguiente archivo y concentra la lógica de la consola (narrativa, colas, permisos, preview, transcripción, manos libres...). Candidato #1 a modularizar (por feature, como ya se hizo con `reconcile.js`/`runStream.js`/`appearance.js`). La lógica pura extraída (`diffState`, `summarizeArgs`) sí está testeada.

### God modules
| Archivo | Líneas | Test |
|---|---|---|
| `server/public/app.js` | 6687 | no |
| `server/src/lib/channels/telegram.js` | 872 | parcial |
| `core/src/storage/sqlite.js` | 609 | 2 casos |
| `core/src/tools/executors.js` | 580 | 22 casos |
| `server/src/routes/chat.js` | 429 | vía integración |

### QUAL-04 · Migraciones
`migrate` (`sqlite.js:147-151`) solo cubre columnas de `messages` y no usa `user_version` → futuros cambios de schema en otras tablas no migrarán (drift en instalaciones existentes).

### Otros
- `eslint.config.js`: solo `js.configs.recommended` + `no-unused-vars`; **sin reglas de estilo ni seguridad**, sin `import` plugin, sin typecheck.

---

## 8. Cobertura de tests

**Fuerte** en core (182) e integración del server (193; `server.test.js` concentra 70). **Huecos**:

- **CLI:** 14 `commands/*` y `tui/app.js` (362 líneas) sin tests; solo `tui/keys.js`, `tui/layout.js`, `lib/qr.js`, `lib/tunnel.js`.
- **`server/public/app.js`:** sin tests (el mayor hueco).
- **Core sin test directo:** `config/identity.js` (hash/verify), `config/app.js`, `config/secrets.js`, `agent/modes.js`, `eval/judge.js`, `tools/schema.js`, `browser/index.js` (solo `findBrowserPath`; `screenshot`/`console_errors` nunca se ejercitan).
- **Server sin test directo:** `lib/agentRun.js`, `lib/sessionView.js`, `lib/ffmpeg.js`, `lib/http.js`, `cli.js`, `static.js`.

**Recomendación:** priorizar tests de las rutas de seguridad (SSRF redirect, `procs.start` args, `bashGuard` con variaciones, `identity`) y un smoke test del CLI.

---

## 9. Roadmap priorizado

### P0 — seguridad, antes de cualquier release
1. **SEC-01**: revalidar host en cada redirect de `fetch_url` + cubrir IPv6-mapped/rangos internos.
2. **SEC-02**: dejar de auto-`import()`ar hooks/plugins; carga explícita/allowlist.
3. **SEC-04**: guarda de host en `screenshot`/`console_errors`.
4. **SEC-03**: quitar `shell:true` para args de usuario en `procs.start` y exigir local/permiso explícito.

### P1 — estabilidad
5. **BUG-01**: chequear `start()` (409) y validar identidad en `finish`.
6. **BUG-02**: drenar runs antes de `store.close()`.
7. **BUG-03**: matar árbol en `bash`; abort/timeout en `runGit`.
8. **BUG-04**: `busy_timeout` + transacciones.
9. **SEC-06**: scrypt async + comparación constante.
10. **SEC-07**: cabeceras de seguridad.

### P2 — calidad
11. **BUG-05/06/07/08/09/10**; `QUAL-03` (logs en errores de core/server).
12. **QUAL-01/02**: modularizar `app.js`, tests de CLI.
13. **SEC-05/SEC-08/QUAL-04**: endurecer entradas privilegiadas, validar `baseUrl`, `user_version`.

### Verificación sugerida tras los fixes
`pnpm lint && pnpm test` (obligatorio). Añadir tests de regresión para SEC-01/03/04 y BUG-01. Los casos dinámicos (SSRF por redirect, doble `interrupt`) se pueden montar con `pnpm mock` + `createTamnoraServer({ port: 0 })`.

---

## 10. Conclusión

Base sólida y defensas deliberadas por encima del promedio para un proyecto sin dependencias. El riesgo se concentra en tres ejes: **(1)** el agente/repo se trata como confiable (SSRF, `import()` automático, `shell:true`), **(2)** las carreras del gestor de runs y el apagado, y **(3)** la deuda de la consola (un archivo de 6687 líneas sin tests). Los P0 son acotados y de bajo riesgo de arreglo; con ellos y los P1 el harness queda en buena forma para exponerse vía túnel.
