# Roadmap: hacer de `tamnora server` el punto más fuerte

Plan de mejoras alineadas con un uso server-first. Reúne siete capacidades que hoy
tienen los agentes de referencia (opencode, Codex, Claude Code) y que acá faltan o
están a medias: **skills on-demand + rules por path, auto-compactación, tareas
programadas, prompt caching / estado server-side, memoria durable, hooks/plugins y
checkpoints/rewind**.

## Objetivo

Que la consola web (`tamnora server`) sea la superficie más potente del harness:
sesiones largas que no se rompen, costo controlado, memoria que persiste entre
sesiones, automatización y capacidad de deshacer. Todo server-first, con la lógica
pura en `core` para poder reusarla luego en CLI/TUI.

## Principios

- **Aditivo**: lo nuevo entra como tools, tablas, rutas y pestañas; casi nada se tira.
- **Sin dependencias de runtime**: solo módulos de Node (SQLite via `node:sqlite`,
  timers propios, `import()` dinámico para hooks/plugins).
- **Server-first**: `core` puro y testeable; el server orquesta (tiene proveedor,
  store, runManager, canales).
- **Un solo seam**: un observador de ciclo de vida en `runAgent` (tool before/after,
  run start/end) que usan auto-compact, checkpoints y, al final, los hooks.

## Decisiones tomadas

1. **Skills**: *progressive disclosure*. Se inyecta solo `name + description + when`
   y una tool `skill({name})` carga el body. Sin auto-carga por `when` (decide el
   modelo, patrón opencode).
2. **Memoria**: por **proyecto** en `.tamnora/memory/` (`MEMORY.md` índice + archivos
   por tema). La escribe el agente (tool `memory`); el usuario la edita desde la
   consola. Lo personal/global lo cubre `profile` (sin solapamiento).
3. **Scheduler**: soporta `agent` (run headless que reusa historial, asesor, Telegram,
   presence) y `shell` (con la allowlist de `procs`). Persistido en tabla `schedules`.
4. **Caching**: sí a `max_tokens` por ronda + flags de capability +
   `cache_control`/`prompt_cache_key`. No (por ahora) a estado server-side tipo
   Responses API (`previous_response_id`): grande y poco portable.
5. **Hooks/plugins**: arrancar con **hooks locales declarados en config** (JS,
   `import()` dinámico), eventos `tool.before/after`, `run.start/end`,
   `session.compacting`. Plugins npm v2 después.
6. **Rewind**: git-based si el workspace es repo, fallback a blobs en disco.
   `POST /api/sessions/:id/rewind` restaura archivos **y** trunca el historial
   (flag para solo archivos).
7. **Alcance**: server-first; la lógica pura (cron, memory, rules, compact, cache)
   vive en `core` para reusar en CLI/TUI.

## Fases

| Fase | Contenido | Motivo |
|---|---|---|
| **1. Contexto y costo** | token accounting, `max_tokens`, prompt caching, skills lazy, auto-compactación | mayor ROI, bajo riesgo, mejora cada corrida |
| **2. Memoria** | tool `memory` + `.tamnora/memory/`, rules por path | conocimiento entre sesiones, reglas contextuales |
| **3. Automatización y seguridad** | tareas programadas, checkpoints/rewind | trabajos recurrentes + deshacer |
| **4. Plataforma** | hooks formales + plugins + (opcional) estado server-side | extensibilidad; el asesor pasa a plugin con modelo propio |

## Estado

- **Fase 1 — completada**:
  - Seam de ciclo de vida en `runAgent` (`onLifecycle`: `run.start/end`,
    `tool.before/after`), base de checkpoints y hooks.
  - `max_tokens` por ronda (`maxOutputTokens`; 0 = default del proveedor) en
    providers, settings (`PUT /api/settings`), config y CLI.
  - Skills on-demand: índice (`buildSkillsIndex`) + tool `skill({name})`;
    `skills.mode: lazy|eager` (lazy por defecto).
  - Prompt caching opt-in (`promptCaching`, por defecto `false`): `cache_control`
    para Anthropic (OpenRouter/Anthropic) y `prompt_cache_key` para OpenAI.
  - Auto-compactación: `compact: { enabled, threshold: 0.75, keepLast: 8 }`;
    `meta.summary` + `meta.summaryCursor`; el historial no se borra.
  - `trimContext` ahora protege los system iniciales (objetivo/resumen).
  - Nota (1.C): el disparador de compactación usa el contexto real del modelo
    (`contextTokens`, que ya manda la consola), así que la calibración fina de
    `chars/token` queda como mejora opcional.
- **Fase 2 — completada**:
  - **Memoria durable** (`core/src/memory/index.js`, puro): `<cwd>/.tamnora/memory/`
    con `MEMORY.md` (índice, acotado a 200 líneas / 25 KB) y un archivo por tema.
    `writeMemory` escribe el tema y su línea en el índice; `searchMemory`, `list`,
    `read`, `delete` y `memoryPrompt` (head del índice al system prompt).
  - Tool `memory` (`read | write | search | list`); `write` = `ask`, via
    `permissions.memory`. La `cwd` de la sesión llega al admin-tool por
    `combineToolset` (`toolContext.cwd`).
  - `memoryPrompt` inyectada por workspace en `createPromptBuilder` (`memory.enabled`).
  - **Rules por path** (`core/src/rules/index.js`, puro): `.md` con frontmatter
    `paths:` (globs). Las estáticas van al system prompt; las contextuales se
    **inyectan en runtime** vía el seam (`tool.after`) cuando una tool toca un
    archivo que matchea (`server/src/lib/rules.js`, dedup por run). Los mensajes
    inyectados son **efímeros**: van al contexto de las rondas siguientes pero no
    se persisten (`runAgent.transient`). Config `rules: ['.tamnora/rules/*.md']`.
  - `/api/memory` (árbol, leer, editar, borrar, guardar índice) + pestaña **Memoria**.
- **Fase 3 — completada**:
  - **Tareas programadas** (`core/src/schedule/cron.js` puro): `every N m|h`,
    `hourly`, `daily HH:MM` y un subconjunto de cron (`*`, listas, rangos, pasos).
    Tabla `schedules`; `lib/scheduler.js` corre un tick cada 30 s y dispara:
    `agent` (turno headless en una sesión, reusa `runManager` → los canales avisan
    solos, con auto-approve) y `shell` (allowlist de `procs`). Rutas
    `/api/schedules` (CRUD + `run`); pestaña **Tareas**.
  - **Checkpoints/rewind**: `lib/checkpoints.js` guarda la pre-imagen de cada
    `write`/`edit` vía el seam `tool.before`, en la casa
    (`checkpoints/<sessionId>.json`), indexada por `sessionId` + id del mensaje del
    usuario. `POST /api/sessions/:id/rewind { turn }` restaura los archivos y trunca
    el historial; `GET /api/sessions/:id/checkpoints` lista los turnos. Acción
    **deshacer cambios** en el menú de cada mensaje del asistente.
- **Fase 4 — completada**:
  - **Hooks** (`core/src/hooks/index.js` + `server/src/lib/hooks.js`): módulos `.mjs`
    de `.tamnora/hooks/*.mjs` o config `hooks[]`, con `{ events: { '<tipo>': fn } }`
    o una función (wildcard). `dispatch(event)` los corre aislados (uno que tira no
    rompe el run) y con los datos redactados (`redactDeep`). Se engancha al seam
    (`run.start/end`, `tool.before/after`), a `session.compacting/compacted` y a
    `advice`. Opt-in por presencia; `GET /api/hooks`.
  - **Plugins** (`core/src/plugins/index.js` + `server/src/lib/plugins.js`): módulos
    `.mjs` de `.tamnora/plugins/*.mjs` o config `plugins[]` que exportan
    `{ name, tools: [{ name, description, parameters, handler }] }`; se exponen como
    `plugin__<plugin>__<tool>` y pasan por permisos (default `ask`). `GET
    /api/plugins`.
  - **Asesor**: puede tener **proveedor y modelo propios** (`app.json -> advisor`
    `provider`/`model`); usa los activos si no están seteados.
- **Roadmap completo.**

Pendiente menor de Fase 1: exponer `maxOutputTokens` y `promptCaching` en la
pestaña *Límites* de la consola (hoy se setean por `tamnora.json`). — **resuelto**:
ambos viven en la pestaña *Límites* (input numérico + checkbox) y en
`PUT /api/settings`; `promptCaching` además se propaga a todos los canales (chat,
Telegram, scheduler, subagentes) y al CLI.

---

## Fase 1 — Contexto y costo

Orden interno: `max_tokens` → skills lazy → token accounting → prompt caching →
auto-compactación.

### 1.0 Seam de ciclo de vida (base de todo)

Observador interno en el loop del agente que expone `tool.before`, `tool.after`,
`run.start` y `run.end`. Lo consumen auto-compact, checkpoints y (Fase 4) los hooks.

- `harness/packages/core/src/agent/runAgent.js`: opción `onLifecycle(event, payload)`
  alrededor de `execute(...)` y en el arranque/cierre del run.
- `harness/packages/server/src/routes/chat.js`: pasa el handler que emite/reacciona.

### 1.A `max_tokens` por ronda

- `runAgent`: nuevo `maxOutputTokens` (0 = default del proveedor).
- `harness/packages/core/src/providers/openaiCompatible.js`: `max_tokens` en el body
  (capability `maxCompletionTokens` para o-series).
- `harness/packages/core/src/providers/ollama.js`: `options.num_predict`.
- `harness/packages/core/src/providers/presets.js`: capacidades por preset.
- Config `maxOutputTokens` (default 4096) en `tamnora.json`, `PUT /api/settings`,
  flag CLI `--max-output-tokens`.

### 1.B Skills on-demand

- `harness/packages/core/src/skills/index.js`: `buildSkillsIndex(skills)` (sin
  `body`); se conserva `buildSkillsPrompt` para modo `eager`.
- Tool `skill({name})` server-side (patrón `agentTools`): usa `findSkill` y devuelve
  el `body`. Permiso `skill: allow`.
- Config `skills: { mode: 'lazy' | 'eager' }` (default `lazy`).

### 1.C Token accounting

- Mantener `estimateTokens` (`core/src/agent/context.js`) y **calibrar** con el
  `usage.prompt_tokens` real (EMA guardada en `settings`).
- Persistir el `context` del modelo por sesión. El disparador de auto-compact usa el
  `context` del modelo (el cliente ya manda `contextTokens`), así que no depende de un
  tokenizador exacto.

### 1.D Prompt caching

- `harness/packages/core/src/providers/cache.js` (nuevo):
  `applyCacheHints(messages, tools, capability)`.
  - Anthropic (vía OpenRouter): `cache_control: { type: 'ephemeral' }` en system,
    tools y el último tramo estable del historial.
  - OpenAI-compatible: `prompt_cache_key` estable + orden `system → tools → historial`.
- Capability `caching: 'anthropic' | 'openai' | 'none'` en cada provider.

### 1.E Auto-compactación (sin borrar historial)

- `harness/packages/core/src/agent/compact.js` (puro): `needsCompaction()` y
  `planCompaction()`.
- `harness/packages/server/src/lib/compact.js`: extrae `summarizeSession` de
  `routes/sessions.js`; `maybeAutoCompact()` resume la mitad vieja y guarda
  `meta.summary` + `meta.summaryCursor` (id del último mensaje resumido).
- `harness/packages/server/src/lib/agentRun.js` (`composeAgentMessages`): arma
  `system + summary + historial posterior al cursor + mensaje del usuario`. Los
  mensajes **no se borran** (no rompe cursores de `session_events`).
- Eventos `compacting` / `compacted` (badge en la consola).
- Config `compact: { enabled: true, threshold: 0.75, keepLast: 8 }`.

### Tests Fase 1

- `core`: `compact`, `cache`, `skills` (puros).
- `server`: rutas con DB temporal (`port: 0`), igual que los tests existentes.

---

## Fase 2 — Memoria

### 2.A Memoria durable

- `harness/packages/core/src/memory/index.js` (puro):
  `memoryRoot(cwd) = <cwd>/.tamnora/memory`, `readIndex` (cap 200 líneas / 25KB),
  `writeMemory` (topic file + una línea en `MEMORY.md`), `searchMemory`.
- Tool `memory` (`read | write | search | list`); permiso `write: ask`, resto `allow`.
- `harness/packages/server/src/lib/prompt.js`: `memoryText` (mismo seam que
  `profileText`); se inyecta el head del índice.
- `harness/packages/server/src/routes/memory.js`: `/api/memory` (árbol, leer, editar,
  borrar) + pestaña **Memoria** en la consola.

### 2.B Rules por path

- `harness/packages/core/src/rules/index.js`: parseo de `.md` con frontmatter
  `paths:`; `staticRules()` (sin `paths`) y `rulesForPath(p)`.
- Estáticas: al armar el prompt. Con `paths`: se inyectan en runtime cuando una tool
  toca un archivo que matchea (usa el seam de Fase 1, dedup por turno).
- Config `rules: ['AGENTS.md', '.tamnora/rules/*.md']`.

---

## Fase 3 — Automatización y seguridad

### 3.A Tareas programadas

- Tabla `schedules(id, name, type, spec, payload, cwd, enabled, last_run, next_run,
  created_at)`.
- `harness/packages/core/src/schedule/cron.js` (puro): `every N m`, `daily HH:MM`,
  subset de cron.
- `harness/packages/server/src/lib/scheduler.js`: tick por minuto; `agent` → run con
  `runManager`; `shell` → allowlist de `procs`; avisa por Telegram/presence.
- `harness/packages/server/src/routes/schedules.js`: CRUD + "correr ahora"; pestaña
  **Tareas**.

### 3.B Checkpoints / rewind

- Seam `tool.before` de `write/edit`: capturar la pre-imagen (git si hay repo;
  fallback a blobs en la casa), indexada por `sessionId` + turno.
- `POST /api/sessions/:id/rewind` con `{ turn }`: restaura y trunca el historial
  desde ese turno (reusa `deleteMessagesFrom`).
- UI: botón "deshacer" por turno del asistente; `/undo` en TUI.

---

## Fase 4 — Plataforma

- **Hooks**: `harness/packages/server/src/lib/hooks.js` — carga local desde config
  (`hooks: ['./hooks/x.mjs']` y `.tamnora/hooks/*.mjs`), `dispatch(event, payload)`
  con aislamiento de errores y `redactSecrets`; **opt-in** (ejecutan código).
  Eventos del seam + `advice`.
- **Plugins v2**: `.tamnora/plugins/*.mjs` + paquetes npm, con contexto estable y
  custom tools (modelo de eventos de opencode).
- **Asesor**: pasa a consumir hooks y a tener **modelo propio**.

---

## Contratos nuevos (resumen)

- **Config**: `maxOutputTokens`, `skills.mode`, `compact{enabled,threshold,keepLast}`,
  `rules[]`, `hooks[]`, `schedules` (tabla).
- **Eventos SSE**: `compacting`, `compacted`.
- **Rutas**: `/api/memory`, `/api/schedules`, `POST /api/sessions/:id/rewind`.

## Riesgos y mitigación

- Token accounting aproximado → calibrar con `usage.prompt_tokens`.
- Auto-compact puede perder detalle → conservar últimos N + summary + memoria.
- Hooks/plugins ejecutan código → opt-in + `redactSecrets`.
- Checkpoints crecen → caps + retención.
- El scheduler necesita el server vivo → documentar + `tamnora autostart`.

## Orden de arranque

Fase 1 completa, empezando por `max_tokens` + skills lazy (ganancia inmediata), luego
prompt caching y auto-compactación.
