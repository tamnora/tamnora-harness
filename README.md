# Tamnora

Este repo contiene **dos proyectos independientes** que comparten tooling, pero no código.

| Carpeta | Qué es |
|---|---|
| [`chat/`](chat/) | **Tamnora Chat**: SPA 100% frontend. Chat con IA en el navegador, sin backend ni procesos locales. React 19 + Vite 8 + Tailwind 3. |
| [`harness/`](harness/) | **Tamnora harness**: agent local CLI-first (estilo opencode). Node puro, **cero dependencias**. Incluye TUI, servidor HTTP y evaluación. |

**No hay imports entre `chat/` y `harness/`.** Cada uno tiene su propio loop de agente, sus propios adaptadores de proveedores y su cliente MCP: son implementaciones paralelas, deliberadamente desacopladas.

## Instalación

Un solo install desde la raíz (pnpm workspace: `chat` + `harness/packages/*`):

```bash
pnpm install
```

El harness no instala nada: usa solo módulos de Node.

## Comandos

Todos se corren **desde la raíz**.

### Chat (SPA)

```bash
pnpm dev        # dev server con HMR → http://localhost:5173
pnpm build      # build de producción → chat/dist/
pnpm preview    # previsualizar el build
```

Las claves van en `chat/.env` (ignorado por git):

```bash
VITE_OPENROUTER_API_KEY=sk-or-v1-xxxxxxxxxxxxx
VITE_SITE_URL=https://tamnora.com
VITE_SITE_NAME=Tamnora Chat
```

### Harness

```bash
pnpm tamnora                 # consola TUI full-screen (REPL si no hay TTY)
pnpm tamnora run "<prompt>"  # ejecutar una tarea headless
pnpm tamnora eval <dataset.jsonl> --model <id> [--trials N]
pnpm tamnora mcp [--json]    # listar servidores MCP y sus tools
pnpm tamnora init            # crea tamnora.json
pnpm serve                   # consola web → http://127.0.0.1:4317
pnpm mock                    # proveedor local de prueba (OpenAI-compatible + Ollama)
```

El harness corre con **cwd = raíz del repo**: lee `AGENTS.md` y `tamnora.json` de ahí, y guarda el estado en `.tamnora/tamnora.db` (SQLite, gitignored). Para trabajar sobre otro proyecto: `pnpm tamnora run "..." --dir ./mi-proyecto`.

Probalo sin red ni claves con `pnpm mock` + `harness/scripts/mcp-echo-server.mjs`.

### Compartidos

```bash
pnpm lint      # ESLint sobre chat/ y harness/ (config única en la raíz)
pnpm test      # tests del harness (node:test) — la SPA no tiene tests
```

## Documentación

- [`AGENTS.md`](AGENTS.md) — arquitectura, convenciones y detalle de ambos proyectos.
- [`chat/INTEGRACION_IA.md`](chat/INTEGRACION_IA.md) — arquitectura del chat: streaming, tool calling, skills, visión, voz.
- [`harness/tamnora.example.json`](harness/tamnora.example.json) — plantilla de configuración del harness.

## Requisitos

- Node.js con `node:sqlite` (Node 22+) para el harness.
- pnpm.
