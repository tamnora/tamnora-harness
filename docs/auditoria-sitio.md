# Auditoría del sitio contra el código

- **Fecha:** 2026-12-07
- **Alcance:** `website/` (7 páginas) contra `harness/packages/{core,cli,server}`.
- **Versión auditada:** `0.29.5`.
- **Método:** extracción de las afirmaciones verificables de cada página (números,
  comandos, flags y features) y contraste con el código, no con la documentación.

## Resumen

El sitio quedó **alineado** con el código. No encontré features prometidas que no
existan. Los números que declara son correctos y los comandos y flags existen.

## Lo verificado

| Afirmación del sitio | Dónde | Resultado |
|---|---|---|
| 21 tools locales | `caracteristicas.html` | ✅ `TOOL_NAMES` tiene 21 |
| 14 proveedores integrados | `caracteristicas.html` | ✅ OpenRouter + 11 presets + genérico + Ollama |
| 13 secciones de ajustes | `caracteristicas.html` | ✅ 13 `data-panel` |
| 0 dependencias de runtime | home y características | ✅ `dependencies: {}` en los 4 paquetes |
| Node 22.13 o superior | home | ✅ `engines.node` |
| 5 tools piden aprobación | `dashboard.html` | ✅ `write`, `edit`, `bash`, `git_commit`, `generate_image` |
| Login obligatorio para el acceso remoto | home | ✅ `bridge` exige usuario configurado (salvo `--insecure`) |
| 12 comandos del CLI | todas | ✅ los 12 de `COMMANDS` aparecen |
| Flags citados (`--goal`, `--criteria`, `--web`, `--init`, `--voz`, …) | todas | ✅ todos existen |

Features que el sitio promete y que confirmé en código (varias con test propio):
`ask_user` / `offer_choices` / `show_plan` / `show_chart`, subagentes (`task`),
MCP HTTP y stdio con `mcp__*`, memoria por proyecto, reglas por path, skills,
hooks y plugins, tareas programadas (`every`/`daily`/cron), deshacer con
checkpoints, `procs` con allowlist, preview con varios túneles (`:8443`/`:10000`),
bridge con QR, actualización con un click, voz (Edge), Telegram, `search_mcp` /
`install_mcp`, `fetch_url` con guarda de host, tools de git y el piso de seguridad
de `bash`.

## Observaciones (ninguna es un error)

1. **`dashboard.html` es una maqueta** y lo dice: *"Datos de ejemplo"* sobre el
   gráfico y una nota en el pie. Los números de las tarjetas son de ejemplo, no
   de una instalación real. Está bien mientras el rótulo siga visible.
2. **`serve` vs `server`**: la home usa `tamnora server --init` / `--web` y
   `caracteristicas.html` usa `tamnora serve`. Son dos comandos reales y distintos
   (`serve` es el server en primer plano; `server` es el daemon con subcomandos),
   pero mezclarlos en el sitio puede leerse como inconsistencia. Sugerencia
   menor: usar `server` en el recorrido de instalación y `serve` sólo donde se
   hable de "primer plano".
3. **"Contexto y costo"** (`caracteristicas.html`): el título menciona costo, pero
   el contenido habla de eficiencia (skills on-demand, auto-compactación,
   `max_tokens` por ronda, prompt caching). Correcto, aunque el harness **no**
   calcula costo en dinero; si algún día se agrega, ese es el lugar.
4. **`--open`**: ya no aparece en el sitio (era el pendiente viejo del rename a
   `--web`). Sólo queda en el `CHANGELOG.md`, documentando el cambio, que es donde
   corresponde.

## Lo que no cubre esta auditoría

- **No cotejé pixel a pixel** el diseño contra la consola real.
- **No probé el sitio en navegadores reales**; el foco fue el contenido.
- Las páginas `contacto.html` y `terminal.html` se revisaron sólo por comandos y
  flags (no tienen afirmaciones numéricas).
