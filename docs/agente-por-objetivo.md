# Agente por objetivo: no para hasta lograrlo

Documento de diseño de la capacidad de **correr el agente contra un objetivo con
criterio de aceptación verificable**, en vez de contra un turno que termina cuando
el modelo deja de pedir tools.

> Estado: **en uso desde la consola y el CLI**. Existen `core/src/agent/objective.js`
> (normalizar/evaluar/reportar/mensajes del intento, puro),
> `core/src/tools/criteria.js` (ejecutar un criterio),
> `core/src/agent/runObjective.js` (loop con intentos y reintentos de verificación),
> `server/src/lib/objectives.js` (criterios con la política de permisos de `bash`),
> el cableado en `POST /api/chat` (eventos `objective`/`verify`, `stopReason`
> `objective_met`/`gave_up`, solo en modo `autonomo`), el guardado por sesión
> (`POST`/`PUT /api/sessions`), el modo **Autónomo** en el pill del composer, el
> **chip + formulario** del objetivo (`public/objective.js`) y la **tarjeta** con
> ✓/✗ por criterio. El CLI tiene `--goal/--criteria/--url`.
>
> **Lo que falta**: la escalada por `ask_user` (sección 5) y los checkpoints por
> intento (sección 6). El hash de no-progreso y el presupuesto del objetivo ya están
> implementados (sección 4), y la tarjeta **sí** se reconstruye al recargar: el
> server guarda el resultado como mensaje `name: 'objective'` y `renderStored` lo
> dibuja, con `NON_CONTEXT_NAMES` dejándolo fuera del contexto del modelo (el mismo
> mecanismo que la tarjeta de compactación, sin migración de esquema).

## El problema

El loop actual (`core/src/agent/runAgent.js`) ya es autónomo **dentro de un
turno**: `MAX_TOOL_ROUNDS = 0`, o sea que sigue hasta que el modelo responde sin
tools. Los frenos son buenos, pero ninguno sabe si el trabajo **sirvió**:

| Freno | Qué mide | Qué NO mide |
|---|---|---|
| `end_turn` | que el modelo dejó de pedir tools | si el código compila, si el test pasa |
| `no_progress` (`NO_PROGRESS_LIMIT = 2`) | que no hay llamadas nuevas | si el resultado logrado es el correcto |
| `repeatLimit` (3) | una llamada `name+args` idéntica | si la estrategia entera es la equivocada |
| `budget` (`maxTokens`/`maxDurationMs`) | costo y tiempo | si el objetivo se cumplió |
| `aborted` | que el usuario cortó | — |

La consecuencia es la de siempre: **«creo que terminé» no es «está verificado»**. Un
run puede cerrar con `end_turn` y una respuesta entusiasta que deja el proyecto
roto, y el usuario recién se entera cuando corre los tests. El botón **Continuar**
(`continuable` en el evento `done`) es la confesión de esa grieta: el harness sabe
que puede haber quedado a medias, pero delega el juicio en la persona.

## La solución

Un **objetivo** con criterios que el propio harness puede ejecutar. El loop externo
es del harness, no del modelo: correr el turno → **verificar** → si falla,
diagnosticar y volver. El modelo nunca decide si cumplió; lo decide la verificación.

```
objetivo  → "migrar la base sin romper el endpoint /api/health"
criterio  → `pnpm test` sale 0  +  GET /api/health devuelve 200
loop      → plan → ejecuta → VERIFICA → si falla, diagnostica y repite
fin       → criterio cumplido · imposible (informe) · presupuesto agotado · necesita humano
```

### 1. El criterio (`core/src/agent/objective.js`, puro)

```jsonc
// tamnora.json -> objective, o por sesión en meta.objective
{
  "goal": "migrar la base sin romper /api/health",
  "criteria": [
    { "id": "tests",  "label": "los tests pasan",
      "run": "pnpm test", "expect": { "exitCode": 0 } },
    { "id": "health", "label": "/api/health responde 200",
      "url": "http://127.0.0.1:4517/api/health", "expect": { "status": 200 } },
    { "id": "grep",   "label": "no quedan referencias a la tabla vieja",
      "run": "git grep -n 'legacy_users'", "expect": { "exitCode": 1 } }
  ]
}
```

- Un criterio es `run` (**bash**, reusa la tool existente) **o** `url` (GET, reusa
  la guarda de `fetch_url`). `expect` declara `exitCode`, `status` o un `stdout`
  que debe contener. `timeoutMs` por criterio (default 120 s).
- Todos los criterios deben pasar (AND). Sin `criteria` no hay objetivo: el pedido
  entra como turno normal.
- La lógica pura (normalizar, evaluar la expectativa contra un resultado, armar el
  informe, decidir el próximo paso) vive en `core` y se testea sin red ni procesos.

### 2. El loop externo (`core/src/agent/runObjective.js`)

`runAgent` **no se toca**: se lo llama en serie desde un loop nuevo.

1. **Intento**: `runAgent(...)` normal, con su propio presupuesto y sus frenos.
2. **Verificación**: se corren los criterios que no pasaron (los que ya pasaron no
   se repiten, salvo `--recheck`).
3. **Cumplido** → `stopReason: 'objective_met'`, `continuable: false`, y la
   respuesta final es el informe de verificación (criterio → resultado), no la
   prosa del modelo.
4. **Falla** → se arma un informe estructurado (criterio, salida recortada, diff de
   archivos tocados en el intento) y se le pasa al intento siguiente junto con una
   instrucción de estrategia: *no repitas el mismo comando; el intento anterior ya
   probó eso y falló así*.
5. **Escalada o corte**: por las tres condiciones de la sección 4.

Cada intento arranca con historial propio (`working` nuevo, objetivo + informe al
principio) para que el contexto no crezca sin control: el conocimiento que viaja
entre intentos es el informe, no todo el transcript.

### 3. Reintentos con backoff

Hay tres reintentos distintos y conviene no mezclarlos:

| Nivel | Qué | Política |
|---|---|---|
| **Transporte** | 429/5xx/red del proveedor | ya existe: `withRetry` en `runAgent`, solo si la ronda no emitió contenido |
| **Verificación** | un criterio falla | se reintenta el criterio `verifyRetries` veces (default 1 para `run`, 3 para `url`) con `[2 s, 5 s]`. Necesario de verdad: `curl /api/health` recién arrancado el proc da `connection refused` durante un segundo y eso **no** es un fracaso del agente |
| **Intento** | el objetivo no se cumple | backoff `[0, 5 s, 15 s, 45 s]` entre intentos (evita el loop apretado contra un modelo caro) |

### 4. Presupuestos y las tres formas de cortar

El loop no puede ser infinito; lo frenan tres cosas independientes. **Implementado**
en `runObjective`, con `reason` en el resultado y en el evento `done` para saber cuál
actuó:

- **`maxAttempts`** (default 2, tope 10): techo de intentos. Se agota con
  `reason: 'attempts'`.
- **`maxTokens` / `maxDurationMs`** de la declaración del objetivo: presupuesto **del
  objetivo**, no de un turno. Se acumulan entre intentos y se chequean **antes** de
  arrancar el siguiente (no reemplazan el presupuesto por turno de `runAgent`, que
  sigue actuando dentro de cada intento). Corta con `reason: 'budget'`.
- **No-progreso entre intentos** (`progressFingerprint`): huella de `(criterios que
  fallan + su detalle + archivos tocados)`. **Tres** intentos seguidos con la misma
  huella cortan con `reason: 'no_progress'` (`NO_PROGRESS_REPEATS = 2`).

Dos decisiones que costó acertar:

- **No se corta a la segunda**: un intento puede fallar idéntico mientras arregla otra
  cosa y recién el siguiente converge. Con límite 1 el loop mataba runs que iban a
  terminar bien.
- **La huella no incluye la salida cruda del comando**: un test que imprime duraciones
  o timestamps cambiaría siempre la huella, y entonces el no-progreso nunca se
  detecta. Se usa el `detail` ya normalizado del criterio (`exit 1 (esperaba 0)`) y la
  lista de archivos, que es lo que de verdad distingue «está trabajando» de «está
  golpeando la misma pared».

Los `stopReason` son `objective_met`, `gave_up` (con `reason`) y `aborted`;
`needs_human` queda para la fase de escalado.

### 5. Escalado a humano (`needs_human`)

Cuando se agota `maxAttempts` o se repite el hash de no-progreso, el harness —no el
modelo— pide una decisión, por el broker que ya existe (`ctx.questions.ask`, el de
`ask_user`): la consola la dibuja como formulario y Telegram como botones.

Pregunta: **seguir con otro intento** (y con qué pista), **cambiar el criterio**,
**volver al checkpoint previo al objetivo** o **darlo por imposible**. Con el
informe al lado: qué criterio falla, la salida, y los archivos que tocó.

Sin UI que pregunte (headless, subagente, scheduler) degrada a
`stopReason: 'needs_human'` con el informe como respuesta: no se cuelga esperando.

### 6. Checkpoints por intento

El manifiesto de checkpoints (`server/src/lib/checkpoints.js`) hoy se indexa por
`sessionId` + `turnId` (el id del mensaje del usuario). Se extiende la clave a
`turnId#attempt`:

- antes de cada intento se abre un checkpoint propio (`createCheckpointer` con
  `turnId = \`${messageId}#${attempt}\``), sin tocar el formato del archivo;
- el intento que falla se puede **revertir solo** (vuelve al estado previo a ese
  intento, no al previo al objetivo) — útil cuando el intento 3 dejó basura;
- `rewind` del mensaje del usuario sigue restaurando todo el objetivo, porque los
  intentos cuelgan del mismo `turnId`;
- la lista de archivos del manifiesto es, de regalo, el *diff de archivos tocados*
  que necesita el informe de diagnóstico.

### 7. Permisos: autorizar el objetivo una vez

Los criterios corren `bash`, que por default es `ask`. Preguntar en cada iteración
haría el loop inusable, y autorizar `bash` entero sería demasiado. La salida es un
**permiso con alcance**: al arrancar el objetivo, una sola confirmación que autoriza
*exactamente* los comandos declarados en los criterios (hash de la lista), válida
para ese objetivo y esa sesión. Cualquier comando distinto sigue preguntando
normal. Se apoya en `evaluatePermission` (`core/src/tools/permissions.js`) y es la
misma idea que el pendiente *permisos con alcance* del roadmap del sitio.

## Contratos (lo que se agrega)

| Pieza | Dónde |
|---|---|
| normalizar/evaluar criterios, informe, decisión | `core/src/agent/objective.js` (puro) |
| loop externo | `core/src/agent/runObjective.js` |
| ejecutar un criterio (`run`/`url`) | `core/src/tools/criteria.js` |
| orquestación con ctx (permisos, checkpoints, preguntas, eventos) | `server/src/lib/objectives.js` |
| `objective` en el cuerpo de `POST /api/chat` | `server/src/routes/chat.js` |
| eventos SSE `objective`, `verify`, `escalate` | `runManager` |
| tarjeta de objetivo con criterios ✅/❌ | `public/cards.js` |
| CLI | `tamnora run --goal "..." --criteria "pnpm test:exit=0"` |

El objetivo se persiste en `meta.objective` de la sesión, así que un `--reload`
puede reanudarlo (se apoya en el pendiente *runs que sobreviven al reinicio*, que
usa el mismo `session_events`).

## Plan por fases

| Fase | Contenido | Por qué primero |
|---|---|---|
| **1. Verificar** | `objective.js` puro + `criteria.js` + un intento y un reintento, sin escalado | es el 80% del valor: ya no cierra sin verificar |
| **2. Frenos** | `maxAttempts`, presupuesto del objetivo, hash de no-progreso, `needs_human` por el broker | convertir un loop abierto en algo que no se cuelga |
| **3. Checkpoints** | clave `turnId#attempt`, rollback por intento, diff para el informe | deshacer barato y diagnóstico real |
| **4. Superficie** | evento SSE, tarjeta en la consola, flags del CLI, `ask_user` para proponer el criterio | usarlo sin editar JSON |

## Riesgos

- **Verificación frágil**: un criterio mal escrito (o un servicio lento) hunde todos
  los intentos. Mitigación: `verifyRetries`, mostrar la salida cruda en el informe y
  poder cambiar el criterio desde la escalada.
- **Costo**: cada intento es un run completo. Mitigación: criterios parciales (solo
  se re-verifica lo que falla) e historial por intento, no acumulado.
- **Ceguera del modelo**: el modelo puede no entender por qué falla. Mitigación: el
  informe va en texto plano con la salida recortada, no un resumen del resumen.
- **Falsa sensación de seguridad**: pasar los criterios no garantiza que esté bien,
  solo que *eso* está bien. El informe lo dice explícitamente: qué se verificó y qué
  no.

## Tests

- `core/test/objective.test.js` (puro): expectativa por `exitCode`/`status`/`stdout`,
  AND de criterios, informe estable, hash de no-progreso, decisión de escalar.
- `server/test/objective.test.js`: proveedor mock que falla dos verificaciones y
  cumple la tercera; corte por `maxAttempts`; corte por hash repetido; degradación
  sin UI a `needs_human`.
