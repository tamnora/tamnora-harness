# Changelog

Todos los cambios relevantes de este proyecto se documentan en este archivo.

El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/)
y el proyecto usa [Versionado Semantico](https://semver.org/lang/es/).

## [0.8.0] - 2026-10-06

### Documentacion

- **Revision de docs y sitio**: se audito cada afirmacion contra el codigo y se
  corrigieron varias inexactas (las API keys **no** se cifran —van en texto plano
  en SQLite—; `--max-steps` no tiene default `8`; "nada se sube a terceros" es
  falso si se elige un proveedor remoto). Se sumaron al sitio y a la guia las
  features de 0.7.1 (tablas markdown, saltos de scroll, agente autonomo y MCP
  con entorno confinado/redaccion). Actualiza `README.md`, `document.md`,
  `AGENTS.md`, `SECURITY.md`, `website/` y la landing.

## [0.7.1] - 2026-10-06

### Agregado

- **Tablas markdown**: la consola renderiza tablas con `|` (encabezado, alineación
  `:--`/`:-:`/`--:`, celdas con `inline` y escape de HTML y de `\|`).
- **Saltos de scroll**: botones flotantes para ir al inicio o al final de la
  conversación, visibles solo cuando hay scroll.

### Corregido

- **Vista previa maximizada**: cubre toda la pantalla. El `backdrop-filter` del
  panel creaba un *containing block* que dejaba el `position: fixed` encerrado en
  la barra; ahora el contenedor se mueve a `body` al maximizar y vuelve a su lugar
  al restaurar (también al cerrar el explorador).
- **Arranque de la consola**: `scrollNavFrame` se declaraba después de
  `initLayout()` y disparaba un `ReferenceError` (TDZ) al cargar.

### Cambiado

- **Indicador de actividad en el footer**: la animación de "pensando/trabajando"
  deja de quedar pegada en cada respuesta; ahora hay una sola en el footer
  (`#sb-activity`) para la sesión activa.
- **Acciones del mensaje**: *copiar / regenerar / editar / borrar desde acá* se
  agrupan en un menú de **tres puntos** (`⋮`) en vez de mostrarse siempre.

## [0.7.0] - 2026-10-05

### Seguridad

- **MCP sin filtracion de entorno**: los servidores stdio ya no heredan
  `process.env`; reciben un baseline minimo mas el `env` declarado (`env:VAR`
  soportado). `inheritEnv: true` es opt-in para servidores de confianza.
- **Redaccion de secretos**: los resultados MCP pasan por `redactSecrets` y
  `/api/mcp` devuelve el `env` enmascarado.

### Cambiado

- **Agente autonomo**: `runAgent` corre hasta `end_turn` (sin tope fijo de
  rondas). Frena por **no-progreso** (llamadas repetidas) o por presupuestos
  opcionales `maxTokens`/`maxDurationMs`, y cierra con un resumen
  (`wrappedUp`). La consola agrega el boton **Continuar**.
- **Ajustes de la consola**: Agente, Sesiones, MCP, Skills, Telegram y
  **Límites** pasan a **pestañas** con ancho acotado (ya no ocupan todo el
  ancho). El formulario MCP suma `inheritEnv` y `env` con `env:VAR`.
- **Consola**: el footer (modo · proveedor · modelo · estado) ahora es
  clickeable y abre el modal de ajustes; el input muestra un **menú de
  comandos `/`** al escribir la barra.

## [0.6.2] - 2026-10-05

### Cambios

- fix(telegram): proveedor de transcripcion dedicado y error claro en la voz

## [0.6.1] - 2026-10-05

### Cambios

- feat(consola): configura Telegram desde la consola y cierra el turno con resumen
- docs(website): actividad colapsable, runs durables, subagentes y Telegram

## [0.6.0] - 2026-10-04

### Cambios

- docs: actividad colapsable, runs durables, subagentes y canales
- feat(server): experiencia remota con actividad colapsable, runs durables, subagentes y canales

## [0.5.1] - 2026-10-02

### Cambios

- docs: como actualizar desde versiones viejas

## [0.5.0] - 2026-10-02

### Agregado

- Preview de **sitios estáticos**: si la carpeta del proyecto tiene un `index.html`
  (o `public/index.html`) y no hay comando de dev, `detectar` en la pestaña *procs*
  ofrece un chip "sitio estático (8080)" que lo sirve con un servidor local sin
  dependencias (`harness/scripts/static-server.mjs`). Desde *preview* se ve embebido
  y con *túnel* se abre la URL pública para verlo desde el celular.
- El **visor de archivos** agrega un botón "vista previa": para `.html`/`.svg` sirve
  el workspace con el servidor estático en un iframe (con sus CSS, JS e imágenes
  relativas) y para `.md` renderiza el markdown.
- La vista previa (pestaña *preview* y visor de archivos) suma selector de tamaño
  **móvil/tablet/laptop/pc/adaptable** y botón **maximizar** (con `Esc` para salir).
- Los botones para mostrar/ocultar los paneles laterales pasan a estar dentro de
  cada panel: *sesiones* tiene su botón de colapsar y, al ocultarse, aparece un
  tirador en el borde para volver a mostrarlo (igual para *archivos*).
- `/new` con una sesión activa abre otra sesión en la **misma carpeta**; el botón
  "+ nueva sesión" (y `/new` sin sesión) abre el selector de carpetas.
- **Carpeta predeterminada** configurable en Ajustes: el selector de carpetas abre
  ahí por defecto (fallback a la casa si la ruta ya no existe).
- El **pie del chat** muestra el uso de contexto del último turno (`contexto 12% ·
  53k/1.0M`) con una **barra de porcentaje** que cambia de color (verde/ámbar/rojo).

### Cambiado

- Las pestañas (chat, proveedores, ajustes) quedan **centradas** en la barra superior.
  `eval` y `runs` salen del topbar y quedan en el menú "más" (los tres puntitos, visible
  en desktop), para des-énfasis en la consola; el CLI y la API siguen igual. En mobile
  el menú "más" agrupa las cinco y muestra la pestaña activa.

### Corregido

- `normalizeModel` no leía `context_window`, el campo que usa DeepSeek para informar
  la ventana de contexto (y que sí trae `context_length` en otros proveedores). Sin
  esto, el footer nunca mostraba el porcentaje de contexto.
- "Gestionar proveedores" (Ajustes y paleta) abría una vista inexistente por usar
  `proveedores` en vez de `providers`; ahora entran al panel correcto y lo refrescan.

## [0.4.1] - 2026-10-02

### Corregido

- `tamnora update` fallaba en Windows con "No se pudo consultar npm": lanzaba
  `npm.cmd` con `spawnSync` sin `shell`, que da `EINVAL`. Ahora usa shell en Windows.

## [0.4.0] - 2026-10-02

### Agregado

- La consola muestra el modo activo (`Plan`/`Build`) como badge junto al nombre del
  agente en cada respuesta del chat; alternarlo con `Ctrl+.` ya no inserta un
  mensaje en el flujo. El modo queda guardado por respuesta.
- `fetch_url` convierte HTML a texto legible (título + cuerpo, sin scripts ni
  estilos), avisa cuando el sitio exige JavaScript o está detrás de Cloudflare y
  no vuelca cuerpos binarios; `raw` mantiene el comportamiento anterior.
- El system prompt del server y `AGENTS.md` listan `fetch_url` y las tools de git,
  para que el agente sepa que puede abrir URLs. `install_mcp` documenta el MCP de
  navegador (Playwright) para webs con JavaScript, con preset en
  `harness/tamnora.example.json`.

### Corregido

- La consola web muestra la versión real en el header (antes `v0.0.0` fijo): se lee
  de `/api/health` y el release actualiza el HTML.
- `tamnora update` reportaba siempre `0.0.0` por una ruta relativa mal calculada, así
  que nunca detectaba "ya estás al día"; ahora resuelve la versión subiendo hasta el
  `package.json` raíz y verifica la versión realmente instalada.

### Cambiado

- Website: se quitó el formulario de login (no tiene sentido en la web pública) y
  el header dejó de mostrar "Ingresar". En su lugar, el hero muestra una tarjeta de
  inicio rápido con los comandos de instalación. La consola demo ya no simula sesión.
- Documentación actualizada: README y las páginas del website reflejan las 12 tools
  locales (incl. `fetch_url` y las de Git), el listado completo de comandos, el MCP
  de navegador para webs con JavaScript/Cloudflare y `tamnora update`/`autostart`.

### Pendiente

- Confirmar el proveedor Xiaomi (`mimo-v2.6-flash`): respondio `429 Too Many
  Requests` (cuota/rate limit del endpoint), no del harness.
- Telegram: audio y voz (transcribir notas de voz y responder con audio).
- Plugins: cargador de plugins locales (fase 2 del apartado ajustes).

## [0.3.1] - 2026-10-02

### Agregado

- Consola (ajustes): campo `env` (lineas `KEY=valor`) en el modal de MCP, para
  cargar las variables de los servidores importados del registro.

## [0.3.0] - 2026-10-02

### Agregado

- Tool local `fetch_url` (http/https) para que el agente pueda leer docs, APIs y
  archivos remotos; bloquea hosts privados/loopback y tiene timeout y tope de
  tamano. Disponible en CLI/TUI/consola/Telegram y en modo plan.
- Importar **skills desde skills.sh**: `POST /api/skills/import` y la tool
  `install_skill` aceptan una URL de skills.sh o un id `owner/repo/skill`, bajan
  el `SKILL.md` (y archivos de apoyo) desde GitHub y lo instalan en la casa.
  (La API de skills.sh pide token OIDC de Vercel; resolvemos por GitHub.)
- Importar **servidores MCP**: `POST /api/mcp/import` y la tool `install_mcp`
  aceptan el nombre del registro oficial de MCP, un snippet JSON (bloque
  `mcpServers`) o una URL del registro. `mcpservers.org` esta detras de
  Cloudflare y no se puede leer desde el server; se puede pegar su JSON.
- Consola (ajustes): barras para importar skills y MCP, con estado y aviso de
  variables de entorno requeridas.

## [0.2.0] - 2026-10-02

### Agregado

- Consola: eliminar sesiones (menu por sesion) y proyectos (borra las sesiones
  de esa carpeta, nunca los archivos). `GET/DELETE /api/projects` y
  `deleteSessionsByCwd`/`listProjects` en el Store.
- Atajo `Ctrl+.` para alternar **Plan / Build** en la consola y la TUI (el modo
  `agent` pasa a mostrarse como "Build"); en la TUI tambien `/modo`.
- Apartado **ajustes** en la consola: alta/baja/edicion de **servidores MCP**
  (se combinan con `mcp[]` de tamnora.json y se recargan al guardar) y de
  **skills** (`<casa>/skills/<slug>/SKILL.md`), con habilitar/deshabilitar. Las
  skills habilitadas se inyectan al system prompt.
- Tools de agente para el chat: `list_mcp`, `install_mcp`, `remove_mcp`,
  `list_skills` e `install_skill` (contenido o URL). Instalar/eliminar piden
  aprobacion (permiso `ask`); en modo plan no se exponen.
- **Preview** de la app en desarrollo y **procs**: deteccion de comandos de dev
  (`package.json`, composer/artisan, PHP), arranque/parada de procesos con lista
  blanca (`processes.allow`) y su log. Preview local (`127.0.0.1:<puerto>`) o
  remoto con un **tunel** aparte (`POST /api/preview/tunnel`).
- **Telegram**: bot por long polling (`telegram.token`/`allowedChatIds` o
  `TAMNORA_TELEGRAM_TOKEN`) que mapea cada chat a una sesion y reenvia al agente
  con streaming; comandos `/new`, `/status`, `/model`, `/provider`, `/mode`,
  `/stop`, `/help`.
- `startTunnel`/`parseTunnelmoleUrls` movidos al core (los usa el server y el CLI).

### Arreglado

- La consola en Windows fuerza UTF-8 (`chcp 65001`) al arrancar, para que no se
  pierdan acentos ni la ñ. Nuevo `document.md` con la referencia completa.
- Los proveedores custom ya se resuelven bien en la CLI, la TUI y la evaluacion:
  antes `runTurn`/`judge`/`runDataset` no pasaban `customProviders`, el adapter
  caia al de OpenRouter e ignoraba el `baseUrl` (un provider propio terminaba
  pegandole a `openrouter.ai`).
- Los fallos de red al llamar a un proveedor muestran
  `No se pudo conectar con <host>...` en vez del crudo `fetch failed` (el error
  conserva el `code` para seguir siendo reintentable).

## [0.1.0] - 2026-10-01

### Agregado

- Casa global de Tamnora (`TAMNORA_HOME` / datos del sistema) con `app.json`,
  base SQLite global, logs y runtime.
- `tamnora server --init|--start|--reload|--stop|--status|--logs`: daemon en
  segundo plano que sobrevive al cierre de la consola.
- Login real (cookie firmada + CSRF + lockout) y `tamnora user` (scrypt).
- `tamnora bridge --start|--reload|--stop|--status`: tunel publico (tunnelmole)
  con QR para abrir la URL desde el celular.
- `tamnora doctor`, `tamnora update` y `tamnora autostart install|remove`.
- `scripts/release.mjs`: release con guard de credenciales, changelog, tag, push
  y `npm publish` (con `--dry-run`).
- Reintentos con backoff ante errores transitorios (429/5xx/red) y cancelacion
  real entre rondas/tools en el loop del agente (evento `retry`).
- Gestion de contexto: recorte de tool-results viejos y descarte de turnos
  antiguos cuando la sesion se acerca al limite del modelo (evento `trim`).
- Consola responsive: en movil la barra lateral es un drawer con backdrop, el
  topbar envuelve y la conversacion usa todo el ancho.
- Tools de Git (`git_status`, `git_diff`, `git_log`, `git_commit`) y diff
  coloreado en la consola para los cambios de `write`/`edit`.
- Acciones por mensaje en la consola: copiar, editar, regenerar y borrar desde
  ese punto (`POST /api/sessions/:id/truncate`).
- Ajustes del agente (modo, proveedor, modelo y auto) en un modal; el topbar
  queda con solo los botones de panel y tema.
- Busqueda global (sesiones y mensajes, `GET /api/search`) y command palette
  (`Ctrl/Cmd+K`) con comandos rapidos.
- MCP completo: recursos y prompts (tools sinteticas `list_/read_resource`,
  `list_/get_prompt`), reconexion de stdio y refresco por `tools/list_changed`.
- TUI: edicion con cursor (flechas/home/end/delete), scroll (pgup/pgdn),
  bracketed paste, contador de contexto, `--mode plan` y restauracion de la
  terminal ante salida/senal.
- CI multi-plataforma y analisis de la consola web del harness.

### Cambiado

- El chat SPA se separo a su propio repositorio (`tamnora-chat`).
- La raiz del repo pasa a ser el paquete publicable `@danieltmn/tamnora`.
- Puerto default `4517`; la base SQLite es global (migra la legacy por proyecto).
- La landing pasa de login cosmetico a autenticacion real.
