# Agente coordinador y trabajos en segundo plano

> **Estado**: **completo (tandas 1, 2, 2.5, 3 y 4)**. Tanda 1 (server): `task({ background: true })`,
> `server/src/lib/jobs.js` con los topes, columnas nuevas de `agents`, los eventos
> `job_start`/`job_end` en el canal global y las rutas `/api/jobs`. Tanda 2
> (consola): la **barra de trabajos** sobre el composer con detener y detener todos,
> `/jobs` y `/jobs stop`, y los jobs en `/api/state`. Tanda 2.5: los permisos de un
> trabajo se ven y se aprueban sin turno abierto. Tanda 3: al terminar un trabajo el
> agente **avisa solo** (`jobs.report: 'auto' | 'manual'`). Tanda 4: los topes y el
> modo de reporte se editan en Ajustes → Límites.

## El pedido

Poder **seguir conversando** con un agente principal (el *coordinador*) mientras
otros agentes trabajan. El coordinador no hace el trabajo: **reparte, vigila y
reporta**. Los que construyen o modifican son **jobs** (subagentes en segundo
plano) que corren con vida propia. La conversación con el coordinador sigue
fluida mientras los jobs avanzan.

Y, al mismo tiempo, la baranda que importa: **que los agentes no se
multipliquen**. Nada de 150 agentes sueltos. Hay que poder **limitarlos** (cuántos,
cuánto duran, cuánto gastan, cuántos puede lanzar el coordinador) y **verlos**
(un panel con todos, con su estado y un botón de parar). El control es del
coordinador y del usuario, no del modelo.

### No es solo para programar

El harness se usa mucho para codificar, pero la misma figura sirve para
**administrar una empresa**: quien conversa es el asistente de confianza (atiende
al dueño, prioriza, reparte) y los jobs son los que investigan un cliente, arman
un informe de ventas, revisan una facturación o preparan un presupuesto. Por eso
las barandas y la lectura del resultado importan más que la jerga técnica: el
resumen de un job tiene que leerse como un informe, no como una consola. Nada de
lo que sigue es específico de código: `task` sirve igual para una planilla, un
correo o una carpeta de documentos.

## Punto de partida (lo que ya existe)

| Pieza | Estado real | Archivo |
|---|---|---|
| Run por sesión | **uno a la vez**; varias sesiones en paralelo sí | `server/src/lib/runManager.js` |
| Segundo mensaje con run activo | `409` salvo `interrupt: true` (el botón ⚡) | `server/src/routes/chat.js` |
| Cola de mensajes | en el cliente, no en el server | `public/` |
| `task` (subagente) | **hecho**: `background: true` lo corre en segundo plano; sin `background` sigue síncrono | `server/src/lib/tasks.js` |
| Signal del subagente | el job tiene su **propio `AbortController`** (`lib/jobs.js`); el síncrono hereda el del turno | `lib/jobs.js` |
| Anidamiento | **no existe**: el subagente no recibe `task` (solo `createTools`), profundidad 1 | `tasks.js` |
| Registro de agentes | tabla `agents` (id, session_id, parent_agent_id, kind, title, status, model, summary) | `core/src/storage/sqlite.js` |
| Eventos por agente | `session_events.agent_id`, `messages.agent_id`; la consola anida por `agentId` | idem |
| Log del turno | `clearSessionEvents(sessionId)` borra solo lo del turno (`agent_id IS NULL`): los eventos de un job sobreviven | idem |
| Canal global | SSE de la consola: `run_start`, `run_end`, `permission`, `permission_resolved` + `snapshot` | `server/src/routes/events.js` |
| Arrancar un turno sin cliente | ya se hace en el scheduler (`runs.start` + `emit`) | `server/src/lib/scheduler.js` |
| Límites | `config.maxRounds/maxTokens/maxDurationMs`, `agents.maxRounds` (default 6), backoff y no-progreso de `runAgent` | `core/src/config/index.js`, `core/src/agent/` |

**El nudo**: `task` espera al subagente dentro del turno. Mientras espera, el
coordinador está ocupado y la sesión no admite otro mensaje.

## El modelo

```
sesión
└── coordinador (turno normal de la sesión: reparte, no trabaja)
    ├── job 1  (subagente en segundo plano, propio run)  → done
    ├── job 2  (subagente en segundo plano, propio run)  → error
    └── job 3  (subagente en segundo plano, propio run)  → aborted
```

- **Coordinador**: el agente de la sesión. Su prompt le dice que **delegue** los
  trabajos y que use los resultados de los jobs para conversar. No necesita un
  modo nuevo: Build con la instrucción de coordinar; **Plan** es el candidato
  natural, porque no escribe (ver *Preguntas abiertas*).
- **Job**: un subagente con vida propia. Tiene fila en `agents`, su propio
  `AbortController`, su presupuesto, su `status` y su resumen final. El
  coordinador puede (y debe) seguir charlando mientras corre.
- **Profundidad 1**: un job **no** puede crear jobs. Ya pasa hoy (el subagente no
  tiene `task`); se mantiene explícito y con test, porque es la baranda número 1
  contra la multiplicación.

## Contrato de `task` en segundo plano

La tool `task` suma un parámetro:

```jsonc
// task({ description, prompt, agent?, mode?, tools?, background? })
{ "background": true }
```

Semántica:

1. **Valida lo mismo que hoy** (agente existe, modo acotado por `clampMode`,
   tools intersectadas) y además las barandas (abajo).
2. **Crea el job** (`agents` row, `kind: 'task'`, `status: 'running'`), arranca
   `runAgent` **sin esperarlo** y devuelve al instante:
   `Job 3f2a "<título>" iniciado (agente: luke, modelo: …). Te aviso cuando termine.`
3. **Signal propio**: el job tiene su `AbortController`; **no** hereda el del
   turno padre (si lo heredara, cerrar la ronda del coordinador o interrumpir el
   turno lo mataría).
4. **Presupuesto propio** (`maxRounds`, `maxDurationMs`, `maxTokens`): los del
   job, no los del turno. Los cortes ya tienen nombre (`CUT_REASONS`: `max_rounds`,
   `no_progress`, `budget`) y se reportan igual que hoy.
5. **Al terminar**, en este orden:
   - `finishAgent(id, { status, summary })` con `status` ∈ `done | error |
     aborted`;
   - el resumen entra a la sesión como mensaje con `name: 'job'` (`agent_id` ya
     existe), para que el coordinador lo vea en su próximo turno sin que el
     usuario copie y pegue nada;
   - evento global `job_end` (barra de trabajos);
   - **auto-turno** del coordinador (opcional, ver *Reporte*): un turno corto que
     dice «terminó el job X: …» y sigue la conversación.
6. **`background: false`** (default) queda igual que hoy: síncrono y con el
   resultado como contenido de la tool. Nada de lo actual se rompe.

`AGENT.md` puede declarar `background: true` para que ese subagente **siempre**
vaya en segundo plano cuando se lo llama sin `background` explícito.

## Datos

Aditivo, sin migración destructiva (ya hay precedente: `ALTER TABLE messages ADD
COLUMN agent_id`).

**`agents`** suma:

| Columna | Para qué |
|---|---|
| `background INTEGER` | distinguir job de subagente síncrono (el panel muestra solo jobs) |
| `stop_reason TEXT` | por qué cortó (`max_rounds`, `budget`, `no_progress`, `aborted`, `error`) |
| `tokens_in INTEGER`, `tokens_out INTEGER` | gasto por job y tope por sesión |
| `finished_at INTEGER` | duración real |
| `meta TEXT` (JSON) | cwd, modo, agente, `tools` efectivas: lo que el panel necesita |

`status` ya admite lo que hace falta (`running` → `done` / `error` /
`aborted`); se documenta como enum en el código.

**`session_events`**: hoy `clearSessionEvents(sessionId)` borra **todo** al
arrancar un turno, así que el log de un job vivo se perdería en el turno
siguiente. Se cambia a:

```sql
DELETE FROM session_events WHERE session_id = ? AND agent_id IS NULL
```

Los eventos del turno del coordinador se siguen limpiando (el cursor de `?from=`
no cambia), y los del job (`agent_id` no nulo) sobreviven mientras el job vive.
Al terminar el job sus eventos se pueden podar (`DELETE … WHERE agent_id = ?`)
después de dejar el resumen como mensaje.

## Eventos y visibilidad

- `GLOBAL_EVENTS` (`routes/events.js`) suma `job_start` y `job_end`; el
  `snapshot` suma `jobs: [...]` con los activos. Con eso el canal **auto-sana**:
  si la tablet se durmió y vuelve, el snapshot le dice qué jobs siguen.
- El detalle del job sigue yendo por el stream de la sesión (ya lleva `agentId` y
  la consola ya anida la tarjeta).
- **Panel de trabajos** (`public/`): barra fija arriba del composer con un renglón
  por job — título, agente, modelo, tiempo, tokens, **botón detener** — y un
  *detener todos*. El `/jobs` del chat lista lo mismo en texto.
- El prompt del coordinador (`buildAgentsIndex`) dice cuántos jobs puede lanzar y
  cuántos hay activos: el modelo **sabe** su tope antes de pedir.

## Barandas (que no se multipliquen)

Esta es la parte que decide si la feature sirve o se descontrola.

| # | Baranda | Default propuesto | Dónde |
|---|---|---|---|
| 1 | **Sin anidamiento**: un job no tiene `task` | fijo | `tasks.js` + test |
| 2 | **Jobs activos por sesión** | `jobs.maxActive` = 2 | `task` background |
| 3 | **Jobs activos en todo el server** | `jobs.maxActiveTotal` = 4 | idem |
| 4 | **Jobs creados por turno** | `jobs.maxPerTurn` = 3 | idem |
| 5 | **Jobs creados por sesión** | `jobs.maxPerSession` = 20 | idem |
| 6 | **Duración máxima del job** | `jobs.maxDurationMs` = 15 min | `runAgent` |
| 7 | **Rondas máximas del job** | `agents.maxRounds` = 6 (ya existe) | `tasks.js` |
| 8 | **Tokens de jobs por sesión** | `jobs.maxTokensPerSession` = 0 (sin tope) | `task` background |
| 9 | **Un solo job que escribe por workspace** | fijo | `task` background, modo `agent` |
| 10 | **Kill switch** | botón + `/jobs stop all` + `cancelAll` al apagar el server | `jobs.js` |
| 11 | **Los límites se rechazan, no se encolan** | — | `task` devuelve texto de error |

Notas de cada una:

- **2, 3, 4, 5**: al pasarse, `task` **no** crea el job y devuelve un error
  legible al modelo: `Tope de trabajos alcanzado (2 activos: "…", "…"). Esperá a
  que terminen o pedile al usuario que los detenga.` Sin cola silenciosa: una cola
  haría que el modelo siga pidiendo y el usuario vea 30 jobs «pendientes».
- **6**: un job en segundo plano no puede quedar colgado toda la noche. Se corta
  con `stopReason: 'budget'` y se reporta el corte.
- **8**: el gasto de los jobs se acumula por sesión; pasando el tope, los nuevos
  se rechazan con el mismo estilo de mensaje. Default 0 = sin tope (se activa
  cuando el usuario quiera).
- **9**: dos agentes escribiendo en el mismo workspace es un conflicto garantizado.
  Mientras haya un job con permiso de escritura activo, otro `task` en modo `agent`
  se rechaza; los de solo lectura (`plan`) sí pueden convivir.
- **10**: parar es del usuario y del coordinador. `cancel` del job llega hasta el
  provider y las tools (igual que el botón detener de hoy). Al apagar el server,
  `jobs.cancelAll()` entra en el mismo `cancelAll` de los runs.
- **11**: los rechazos son **texto para el modelo**, no excepciones: el
  coordinador los lee y sigue la conversación («no pude lanzarlo, ya hay dos»).

## Permisos de un job

Un job en segundo plano puede necesitar un `ask` (escribir, correr `bash`). Hoy el
`onAsk` del turno emite `permission` y espera; con el turno cerrado, ese permiso
tiene que vivir en el canal global (que ya lo reenvía a toda pestaña, y el
`snapshot` lo repone).

Política propuesta:

- `jobs.ask: 'wait' | 'deny'` (default `'wait'` con vencimiento).
- La tarjeta de permiso sale **fuera del turno**, en la barra de trabajos, con el
  nombre del job.
- **Vence a los 10 minutos** → `deny` (así un job no queda colgado esperando para
  siempre si nadie mira la pantalla).
- Si la sesión está en **full autónomo**, el job aprueba solo, igual que el turno.
- En Telegram/correo, el permiso llega como el de un turno normal (los canales ya
  escuchan el canal global).

## Endpoints

Están en `docs/server-endpoints.md` (lo exige `test/docsSync.test.js`):

| Ruta | Para qué |
|---|---|
| `GET /api/jobs` | jobs activos y últimos terminados (por `?sessionId=`), más los topes vigentes |
| `POST /api/jobs/:id/stop` | detener un job |
| `POST /api/jobs/stop-all` | detener todos (kill switch) |

El alta no es una ruta: es `task({ background: true })` desde el turno.

## Plan de implementación

**Tanda 1 — server (sin UI)** — **hecho**
`server/src/lib/jobs.js` (registro en memoria + `AbortController` + barandas),
`task` con `background`, `session_events` filtrando por `agent_id`, columnas
nuevas de `agents` (`background`, `stop_reason`, `tokens_in/out`, `finished_at`,
`meta`), `job_start`/`job_end` + `snapshot.jobs` en el canal global, rutas
`/api/jobs`, `stopAll` + `waitForIdle` al apagar, y el prompt del coordinador
(`agentsIndexPrompt`) con la instrucción y su tope. Tests en
`server/test/jobs.test.js`; al terminar, el resumen queda como mensaje `name: 'job'`
en la sesión (la consola lo muestra y el coordinador lo ve en su próximo turno).

**Tanda 2 — consola** — **hecho**
La barra de trabajos (`public/jobs.js`, texto puro en `public/jobsFormat.js`)
sobre el composer: renglón por job con tiempo, agente y modo, botón **detener** y
**detener todos**. Se repinta con `/api/state` (nuevo campo `jobs`, y `diffState`
lo pasa al diff) y con los eventos globales `job_start`/`job_end`; se filtra por
la pestaña activa (`rerenderJobs` al cambiar de sesión). `/jobs` y `/jobs stop` en
`public/commands.js`. Tests: `test/jobsFormat.test.js`, el `diffState` de
`reconcile.test.js`, `/api/state` en `jobs.test.js` y el grafo de imports en
`consoleModules.test.js`.

**Tanda 2.5 — permisos fuera del turno** — **hecho**
Un trabajo que pide un `ask` con el turno ya cerrado aparece en `/api/state`
(`permissions`) y la consola lo muestra: la tarjeta se cuelga del pane de la
sesión (`showStandalonePermission`) y se aprueba con `POST /api/permissions/:id`
(el mismo endpoint de siempre). Vence por el broker de aprobaciones (`deny`).
Si la sesión está en **full autónomo**, el job aprueba solo (`isAutoApprove`).
Lo cubre el test *«un permiso pedido por un trabajo …»* en
`server/test/jobs.test.js`.

**Tanda 3 — reporte** — **hecho**
`server/src/lib/jobReport.js` (`reportJobTurn`): al terminar un trabajo, si
`jobs.report` es `'auto'` (default) y la sesión quedó libre, corre un **turno
corto** del agente en la misma sesión con el resumen como disparador
(`Aviso automático: el trabajo … terminó`) y su respuesta queda en el hilo. Es
acotado a propósito: **no puede lanzar trabajos nuevos** (se le pasa `jobs: null`
a `task`, así un reporte que lanza un trabajo no arma un bucle) y tiene tope de
rondas (`REPORT_MAX_ROUNDS = 4`). Si el trabajo termina mientras el turno del
coordinador sigue (lo normal), espera a que la sesión quede libre con tope de
reintentos; si sigue ocupada, el resumen ya está en el historial. Con
`'manual'` no hay auto-turno. Tests: los dos de auto-reporte en
`server/test/jobs.test.js`.

**Tanda 4 — ajustes** — **hecho**
Ajustes → **Límites** tiene el bloque **Trabajos en segundo plano** con los seis
topes (`maxActive`, `maxActiveTotal`, `maxPerTurn`, `maxPerSession`,
`maxDurationMs` en minutos, `maxTokensPerSession`) y **al terminar un trabajo**
(`auto` / `manual`). Se guardan en el setting `jobLimits` / `jobReport`
(`PUT /api/settings { jobs }`), pisan a `config.jobs` de `tamnora.json` y se leen
**en vivo** (`jobs.limits` es un getter): cambiarlos no pide reiniciar. `0` = sin
tope. Test: *«los topes de trabajos se editan desde Ajustes …»*.

## Preguntas abiertas (a decidir antes de la tanda 1)

1. **¿El coordinador va en modo Plan?** Plan no escribe, y delegar en un job es lo
   que escribe. Es la forma más limpia de garantizar «el principal no trabaja».
   La contra: en Plan el coordinador no puede tocar nada por su cuenta.
2. **¿Auto-turno al terminar un job?** Con `'auto'` el coordinador te avisa solo;
   con `'manual'` el resumen queda en la sesión y lo lee cuando le escribas.
3. **Defaults de los topes.** Los de la tabla son conservadores a propósito; se
   ajustan en Ajustes sin tocar código.
4. **¿Los jobs cuentan como «agentes» en el panel de subagentes?** Propuesta: no
   se mezclan (el panel de subagentes es el catálogo, el de trabajos es lo vivo).
