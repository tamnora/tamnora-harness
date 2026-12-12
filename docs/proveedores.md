# Proveedores, modelos y esfuerzo

> Movido de `AGENTS.md`. Registro en SQLite, API keys enmascaradas, capacidades por modelo, catalogo y esfuerzo de razonamiento.

## Proveedores y ajustes

Los proveedores y la seleccion activa viven en **SQLite** (tablas `providers` y
`settings`), fuera de `tamnora.json` (secretos en `.tamnora/`, gitignored).

- `composeProviderSettings({ providerId, stored, config, customProviders })` (en
  `config/providers.js`) mezcla el registro guardado sobre `tamnora.json`.
- El CLI (`run`/`repl`) y el server resuelven con `resolveCliProvider` /
  `ctx.providerSettings`: **provider y modelo activos** salen de `settings`, con
  fallback a `config.provider`/`config.model`.
- API keys: se guardan por proveedor (`apiKey: "env:VAR"` soportado) y se devuelven
  **enmascaradas** al cliente (`apiKeyHint`).
- **Capacidades por modelo** (`core/src/providers/capabilities.js`): cada modelo
  trae `capabilities` (`vision`, `image`, `video`, `tts`, `stt`, `tools`,
  `reasoning`), híbrido entre las modalidades que reporta el proveedor (las de
  OpenRouter) y un mapa heurístico por familia de id para los que no reportan
  nada. El picker de modelos las muestra como chips y se **busca por ellas**; el
  pill del modelo las lista en el tooltip. Y las tools las usan para resolver
  con **el mismo modelo del chat**: `generate_image` genera con el modelo activo
  si tiene salida de imagen (y la voz con `POST /audio/speech` si el modelo
  habla, ver *Voz*). El modal de proveedores **autocompleta el base URL** desde
  el preset conocido (`data-autofill` no pisa lo que escriba el usuario), y el
  `baseUrl` se **normaliza** (`apiRoot` en `providers/utils.js`): si el usuario
  pega la URL completa del endpoint (`…/v1/chat/completions`) se recorta el
  sufijo y no se arman rutas duplicadas (aplica a providers, imagen, TTS y
  transcripción).
- **Catálogo y selección de modelos**: el campo `modelos` de un proveedor (lista
  manual) **suma** al catálogo del API (sin duplicar ids; es el catálogo entero
  solo cuando el API no lista o falla) y no limita lo que se puede elegir. La
  selección visible vive en `visibleModels` del proveedor (vacía = mostrar todo);
  el picker **elegir modelos** tiene vistas `todos | gratis | seleccionados` más
  las acciones `marcar todo`/`vaciar`, y `GET /api/models` devuelve `models` (el
  catálogo completo, para buscar) y `visibleModels` (la selección).
- **Alcance estricto** (`strictScope` en `settings`): un toggle **global y combinable**
  con cualquier modo. Cuando esta activo, `scopeDirective(true)` (`core/src/agent/scope.js`)
  agrega al system prompt una directiva para hacer **solo lo pedido** (sin refactors,
  mejoras ni cambios fuera del pedido; preguntar antes de ir mas alla). Se inyecta por
  `scopeText` en `createPromptBuilder` (server) y en `buildSystemPrompt` (CLI), asi que
  aplica a consola, Telegram, subagentes, `run` y `repl`. Se prende desde la pestaña
  Agente de la consola, `--strict`/`--no-strict` (run/repl), `/estricto` (repl y
  Telegram) y `PUT /api/settings`.

## Esfuerzo de razonamiento

Un vocabulario comun (`off | low | medium | high | max`; vacio = `auto`/default)
que cada adaptador traduce al parametro de su proveedor
(`core/src/providers/reasoning.js`). `normalizeEffort` acepta alias (`none` →
`off`, `minimal` → `low`, `xhigh`/`ultra` → `max`).

- **Precedencia**: cuerpo de `POST /api/chat` > `meta.effort` de la sesion >
  setting global `activeEffort` > `config.effort`.
- **Mapeo por proveedor** (propiedad `reasoning` del adaptador): `deepseek` →
  `reasoning_effort` + `thinking.type`; `openai` → `reasoning_effort` (`max` se
  recorta a `high`); OpenRouter/Gemini/xAI → `reasoning_effort`; Ollama →
  `think`; el adaptador generico de OpenAI-compatible y los proveedores custom
  quedan en `none` (no mandan el parametro, asi un modelo sin razonamiento no
  rompe con un 400).
- Se elige desde el pill `#effort-pill` del composer, el select de **Ajustes →
  Agente**, `PUT /api/settings { effort }` (default global), `PUT
  /api/sessions/:id` (por sesion), y en el CLI con `--effort` y `/esfuerzo`
  (REPL); el header del REPL muestra el nivel activo. En **móvil** el pill abre el
  modal en vez de su menú, igual que el de modo.
- `runAgent` lo reenvia a `streamChat` y a la ronda final. Los subagentes usan su
  propio `effort` (si no declaran uno, heredan el del run).
