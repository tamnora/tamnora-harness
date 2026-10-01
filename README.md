# Tamnora Harness

Harness local para IAs: un agente **CLI-first** (estilo opencode) en Node puro,
con TUI, consola web, tools locales, MCP y evaluacion de modelos.

- **Sin dependencias**: solo modulos de Node (`node:sqlite`, `node:crypto`, ...).
- **Local**: corre en tu maquina y guarda el estado en tu casa local.
- **Multi-proveedor**: OpenRouter, OpenAI-compatible (DeepSeek, Groq, Mistral,
  xAI, Together, Fireworks, Cerebras, Perplexity) y Ollama.

## Instalacion

```bash
npx @danieltmn/tamnora --help
# o global
npm i -g @danieltmn/tamnora
```

Requiere **Node.js >= 22.5** (por `node:sqlite`).

## Uso rapido

```bash
tamnora init                  # crea la configuracion (proveedor, modelo)
tamnora                       # consola TUI full-screen (REPL si no hay TTY)
tamnora run "hola"            # tarea headless
tamnora eval <dataset.jsonl>  # evaluacion de modelos
tamnora mcp                   # lista servidores MCP y sus tools
tamnora serve                 # consola web
```

### Server y acceso remoto

```bash
tamnora server --init         # arranca el server (segundo plano)
tamnora server --status       # estado
tamnora server --stop
tamnora bridge --start        # abre un tunel publico (tunnelmole) + QR
tamnora bridge --stop
```

`tamnora server` corre en segundo plano y sobrevive al cierre de la consola.
`tamnora bridge` abre un tunel para trabajar de forma remota; mostralo por QR
para abrirlo desde el celular.

## Documentacion

- [`AGENTS.md`](AGENTS.md) — arquitectura del harness, tools, MCP, evaluacion y
  convenciones.
- [`harness/tamnora.example.json`](harness/tamnora.example.json) — plantilla de
  configuracion.
- [`SECURITY.md`](SECURITY.md) — modelo de amenaza y reporte de vulnerabilidades.

> El chat SPA (Tamnora Chat) vive en su propio repositorio: `tamnora-chat`.

## Desarrollo

```bash
pnpm install
pnpm tamnora        # TUI / REPL
pnpm serve          # consola web
pnpm mock           # proveedor local de prueba (OpenAI-compatible + Ollama)
pnpm test           # tests (node:test)
pnpm lint           # ESLint
```

## Licencia

MIT.
