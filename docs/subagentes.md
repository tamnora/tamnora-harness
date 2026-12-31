# Subagentes

> Movido de `AGENTS.md`. Formato `AGENT.md`, contrato de ejecucion, `clampMode`, menciones y reporte del corte.

Definiciones en markdown (`AGENT.md` con frontmatter) en `<casa>/agents/<id>/` o
`<cwd>/.tamnora/agents/<id>/` (tambien `<id>.md` suelto). El registro vive en
`core/src/agents/`; el workspace gana sobre la casa en colisiones de id. El
estado on/off vive en el setting `disabledAgents`.

```md
---
name: Revisor
description: Busca bugs en los cambios
provider: openai             # opcional (default: el del run)
model: gpt-...               # opcional
mode: plan                   # plan | agent | voice
effort: high                 # opcional
maxRounds: 6
background: true             # opcional: siempre en segundo plano (job), sin pedirlo en el task
tools: read, grep, glob
skills: code-review, tests   # ausente/null = todas; [] = ninguna
---
Instrucciones del subagente...
```

- **Mencion explicita en el chat** (`@luke`): `server/src/lib/mentions.js` resuelve la
  mencion **antes de abrir el SSE** (una vez abierto ya no se puede responder 400) y
  agrega una directiva de sistema para que el turno delegue con `task` en ese
  subagente. Un id que no existe responde 400 con los habilitados: antes lo tomaba el
  agente principal en silencio. Se usa el **id** (no el `name` del frontmatter, que
  puede tener espacios) y un email (`luke@ejemplo.com`) no es mencion. En la
  consola, escribir `@` al principio del mensaje abre la lista de subagentes
  habilitados (`updateMentionMenu` en `public/commands.js`, lógica pura en
  `mentionQuery`/`mentionMatches` de `public/chatFormat.js`).
- Se listan en el system prompt del agente principal (`buildAgentsIndex`) y se
  delegan con `task({ agent: "<id>", prompt })`; sin `agent` se crea uno ad hoc
  de solo lectura. `task` expone `agent` como enum solo con los habilitados.
- **Contrato de ejecución** (`server/src/lib/tasks.js`): el subagente trabaja,
  reporta y **se detiene**. Corre con los mismos permisos y presupuestos que el
  turno padre (`autoApprove`/`onAsk`/`onQuestion`, `maxTokens`, `maxDurationMs`,
  `stallWarnMs`): antes no los heredaba, asi que todo permiso `ask` caia en `deny`
  y un subagente con escritura reportaba "no pude" cuando el harness le habia
  dicho que no. Su techo de rondas sale de `resolveMaxRounds`: un `maxRounds: 0`
  en el AGENT.md significa **"no declarado"** (asi lo normaliza
  `parseAgentMarkdown`), no "sin tope"; en `config.agents.maxRounds` el `0` **si**
  es sin limite. Si lo corta el tope de rondas, el no-progreso o el presupuesto,
  el `agent_end` lleva `stopReason`/`reason`/`rounds`/`wrappedUp` y el informe al
  padre lo dice ("se cortó por el tope de rondas a las N rondas"): antes todo
  corte se reportaba como `done`. `stall` y `retry` se reenvian con su `agentId`.
- Cada subagente aporta provider/modelo/modo/tools/skills/esfuerzo/maxRounds y su
  propio system prompt (`buildSubagentPrompt`), pero **nunca amplia el modo del
  padre** (`clampMode` en `server/src/lib/tasks.js`). Las skills declaradas
  reemplazan el bloque general (`skillsBlockFor`); `[]` no inyecta ninguna y
  ausente hereda todas. El catalogo del padre no se hereda dentro del subagente.
- **`background: true`** en el frontmatter hace que ese subagente vaya **siempre**
  en segundo plano (job, ver `docs/coordinador.md`) cuando el `task` no trae
  `background`; un `background` explicito en la llamada manda. El argumento se
  normaliza (`asBool`: `true`/`"true"`/`1`/`"yes"`), porque los modelos mandan
  strings aunque el schema pida boolean.
- CRUD en la consola (panel derecho → **config → subagentes**) y en `/api/agents`; el modal
  edita frontmatter + cuerpo, con el tilde **en segundo plano** (`background`).
  Guardar sin el campo conserva el que ya tenia el AGENT.md. `DELETE` solo borra
  los de la casa (los del workspace se administran en el repo).
- Tests: `core/test/agents.test.js` (parseo/registro),
  `server/test/agents.test.js` (CRUD y resolucion del subagente) y
  `server/test/subagentRuntime.test.js` (frenos, reporte del corte, permisos y
  reenvio de `stall`).
