# CLI y REPL

> Movido de `AGENTS.md`. El harness local por terminal: `run`, `repl` y sus flags.

## Harness local (CLI-first)

```bash
pnpm tamnora                      # REPL de linea en la terminal
pnpm tamnora repl                 # idem (alias explicito)
pnpm tamnora run "hola" --provider openrouter --model <id>
pnpm tamnora init                 # crea tamnora.json
```

- Config en `tamnora.json` (ver `harness/tamnora.example.json`) + instrucciones desde `AGENTS.md`.
- Estado en la base global de la casa (SQLite via `node:sqlite`, sin dependencias nativas).

- **Aviso de instrucciones** (`core/src/config/instructions.js`):
  `inspectInstructions(cwd, files, { warn })` mide cada archivo y el total en
  bytes/tokens; `instructionLevel` combina un umbral absoluto (`instructionsWarn`
  en `tamnora.json`: `tokens` 8k, `hardTokens` 16k) con el **porcentaje de la
  ventana** del modelo cuando se conoce (`contextPercent`, default 10). No
  recorta: avisa en `tamnora doctor` (línea `AVISO`), al arrancar `run`/`repl`
  (stderr), en el log del server, en `GET /api/health` (`instructions`) y con un
  toast único en la consola (dedupe por bytes+tokens). Es la señal que faltaba
  cuando otro runtime recorta `AGENTS.md` en silencio.

- **Auditoría y corte** (`core/src/config/instructionAudit.js` + `GET /api/instructions`):
  `auditInstructions(text)` parte el archivo por `##` (salteando los títulos de
  los bloques de código) y devuelve bytes/tokens por sección, el **árbol de
  títulos** (cada uno con el peso de su subárbol y si es hoja), títulos repetidos
  y bloques. La consola la usa en `/evaluar-agents`: mide, muestra las **hojas**
  más pesadas (un `##` que contiene todo el archivo no dice dónde cortar) y
  recién ahí el modelo arma el plan (índice corto en `AGENTS.md`, detalle en
  `docs/`, reglas por path en `.tamnora/rules/*.md`). No escribe hasta que se le
  da el OK; `/evaluar-agents aplicar` salta el plan y ejecuta el corte.
  `/instrucciones` (alias `/init`) es el comando que crea/actualiza `AGENTS.md`.

## REPL de terminal

`harness/packages/cli/src/commands/repl.js` es la unica entrada interactiva por
terminal: **no** usa pantalla completa ni modo raw, va linea por linea con el
prompt `tamnora> ` (readline, historial de 200).

- Conserva el historial de la conversacion entre mensajes y lo persiste en la
  sesion de SQLite (una sesion `REPL` por corrida).
- Permisos `ask`: los pregunta en la misma linea con `[y/N]` (`onAsk`).
- Comandos: `/model` `/provider` `/system` `/estricto` `/esfuerzo` `/clear` `/session` `/exit`
  (alias `/quit`, `/effort`).
- Flags: `--provider`, `--model`, `--dir`, `--mode`, `--max-steps`, `--tools`,
  `--no-tools`, `--strict`, `--no-strict`, `--effort`, `-y/--yes`, `-h/--help`.
- **`--mode agent|autonomo|plan|voice`** (default: `settings.activeMode`): recorta
  las tools con `toolset.setEnabled(enabledFor(mode), { readOnly, writeExtensions })`
  y suma el `systemPrompt` del modo al prompt. Plan queda sin `write`/`bash`; Voz
  mantiene `write`/`edit` pero **solo `.md`/`.json`** (`writeExtensions` viaja hasta
  `createTools`, donde se aplica aunque el permiso sea `allow`); el modo se fija al
  arrancar y no cambia en caliente: no hay `/modo` en el REPL.
- No hay diff lado a lado ni cola de mensajes: mientras el turno corre, lo que se
  escribe se descarta.
