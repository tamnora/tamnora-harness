# Voz: TTS, dictado y manos libres

> Movido de `AGENTS.md`. Sintesis de voz, la tool `speak`, el dictado del input y el loop conversacional.

## Voz (TTS)

El agente **narra su progreso** (y, si se activa, **lee la respuesta final**): las
frases de progreso son cortas y armadas con **plantillas** a partir de los eventos
del run (`lib/announcer.js`), sin llamar al modelo. El cliente de sintesis (`core/src/tts/edge.js`, port del cliente de
voice-tts) usa el **WebSocket global de Node 22+** (undici acepta `origin`/`headers`
como bag no estandar) contra el servicio Edge Read Aloud: voces neuronales gratis,
sin API key ni dependencias. Salida **buffered** (`sintetizar(texto) -> Buffer`):
las frases son cortas y el MP3 ronda los 50-150 KB.

- **Motor de síntesis** (`server/src/lib/ttsEngine.js`): `sintetizarVoz(ctx, ...)`
  usa `POST /audio/speech` del proveedor cuando el modelo **habla** (capacidad
  `tts`, o el ajuste `app.json` -> `tts.model`); si no, o si el proveedor falla,
  cae a Edge. Una voz de Edge que el proveedor no conoce se reintenta una vez
  con `alloy`. El endpoint `GET /api/tts` y Telegram pasan por este helper (el
  `doctor --voz` sigue probando Edge directo).
- Los eventos del turno llevan `say` (la frase): `start`, `tool_call` (deduplicada y
  **como mucho una cada 20 s**, `createFiltroTools`), `done`/`aborted`/`error`.
  `say` viaja en el payload del evento, asi la consola no duplica plantillas.
- **Leer la respuesta**: `tts.announce.answer` (default off) hace que al cerrar el
  turno la consola lea la **respuesta final limpia** (`speechText` en
  `public/markdown.js`: saca bloques de codigo, tablas y marcas de markdown, y
  recorta a ~1500 chars) en vez de la plantilla de cierre. Si la respuesta era solo
  codigo, cae al cierre.
- **Consola web**: la pestaña Voz de ajustes (activar, voz, velocidad, que anunciar)
  persiste en `app.json` -> `tts`. **Un único reproductor global** (`#audio-player`)
  encola TODO el audio (narración, `speak`, `/audioresumen`, prueba de voz) y
  reproduce **de a uno, en orden**, con controles visibles (pausa/play, barra de
  progreso, contador de cola y **detener** que vacía la cola). Antes cada audio
  abría su propio `<audio>` y, si el modelo pedía dos, sonaban encimados y sin
  forma de pararlos. Solo narra un turno **vivo** (`turn.live`): el replay de una
  reconexion no habla, y una frase encolada hace mas de 45 s se descarta (`maxAgeMs`).
  La **respuesta final** no vence: puede quedar en cola detras de un audio largo
  y hay que leerla igual. El autoplay lo habilita el click en el switch de ajustes.
- **Tool `speak`** (`core/src/tools/`): cuando el usuario pide audio, el agente
  llama `speak({ texto })` y el **cliente** sintetiza y entrega (la consola encola
  el audio en el reproductor global y deja un botón *escuchar* en la tarjeta;
  Telegram manda una nota de voz). El executor solo valida/acota el texto
  (`MAX_SPEAK_TEXT`), porque la entrega depende de cada cliente; el endpoint
  `/api/tts` vuelve a acotar a `MAX_TEXTO` (2000).
- **Telegram**: manda audio **solo si el usuario lo pide explicitamente**: la tool
  `speak` (ej. "Responde con audio: ...") o `/audioresumen`. El cierre del turno
  **no** manda nota de voz, ni siquiera con la voz activada; el texto del resumen de
  cierre se sigue mandando como mensaje. La nota de voz usa OGG/Opus con `ffmpeg`
  en el PATH (`sendVoice`, `lib/ffmpeg.js`) y cae a MP3 (`sendAudio`) sin ffmpeg.
  Un fallo del TTS se loguea y no rompe el run.
- Servicio no oficial: si todo empieza a dar 403, cambio de protocolo/token de
  Edge (actualizar `EDGE_VERSION`/`TRUSTED_CLIENT_TOKEN`). Desde octubre de 2026
  la sintesis se hace por `api.msedgeservices.com/tts/cognitiveservices/websocket/v1`
  (Edge 155) con el token como `Ocp-Apim-Subscription-Key`; el host viejo
  (`speech.platform.bing.com/edge/v1`) responde 403. La **lista de voces** sigue
  en el host viejo. Tope de texto por sintesis: `MAX_TEXTO` (2000).
- **Reintento y rate-limit**: `sintetizar` reintenta **una** vez un fallo de
  transporte antes de recibir audio (`opciones.reintentos`/`pausaReintentoMs`).
  Un corte a mitad de stream no se reintenta (seria audio truncado) ni un rechazo
  con la conexion abierta (el servicio decidio). El servicio se **queja si se le
  abren conexiones seguidas** (fallo de handshake): entre sintesis hay que esperar
  (~3 s), y por eso el canary y `doctor --voz` esperan antes de cada intento. Los
  formatos `riff-*`/`raw-*` ya **no sirven** (cierra sin mandar audio): solo MP3.
- **Canary de servicios vivos**: `pnpm canary` corre `core/test/servicios-vivos.test.js`
  con `TAMNORA_LIVE=1` y toca los servicios de verdad (sintesis real, catalogo de
  voces e ida y vuelta TTS->STT con ffmpeg en el medio). Sin `TAMNORA_LIVE` esos
  tests quedan *skipped*. Lo agenda el workflow `.github/workflows/canary.yml` (cron
  diario + `workflow_dispatch`) para enterarse de un cambio de protocolo antes que
  un usuario. `tamnora doctor --voz` es la version local: sintetiza con la voz
  configurada y, si falla, con la default para distinguir "servicio caido" de
  "esa voz ya no existe".
- Voz default `es-AR-ElenaNeural` (`VOZ_POR_DEFECTO`), configurable desde la
  pestaña Voz o `PUT /api/tts/settings`.

## Dictado en el input

El micrófono del composer (`#mic-btn`, `MediaRecorder`) graba, manda el audio a
`POST /api/transcribe` como data URL base64 y **pega el texto en el input** para
editarlo antes de enviar. El endpoint reusa `lib/transcribe.js` (el mismo helper que
las notas de voz de Telegram) contra `POST {baseUrl}/audio/transcriptions`.

El proveedor activo no siempre sabe transcribir (p. ej. DeepSeek), así que hay un
proveedor/modelo propio (`app.json` -> `transcribe`, pestaña **Transcripción**) con
fallback: ajuste propio -> lo configurado en Telegram -> proveedor activo (`whisper-1`).
La misma pestaña elige el **motor**: `server` (el proveedor de arriba), `google`
(servicio de voz de Chromium/Google **desde el servidor**, sin API key ni depender del
navegador; `core/src/stt/google.js`, análogo no oficial al TTS de Edge) o `browser`
(Web Speech API del navegador, en vivo, sin pasar por el server; necesita el servicio
de Google y falla con `network` en Brave/sin internet).
Tiene un botón **probar** que graba con el micrófono y muestra ahí mismo el texto
devuelto (misma grabación que el composer vía `createRecording`).

La grabación del servidor usa **Web Audio** y devuelve un **WAV** (16 kHz mono PCM), no
el WebM de `MediaRecorder`: Groq rechaza (`400`) el contenedor "en vivo" de Chrome. El
botón del micrófono hace la **cuenta 3-2-1** (verde, titilando) y luego queda grabando
(verde); espera una **cola** (`REC_TAIL_MS`) antes de cortar, para no perder las
primeras/últimas palabras. No hay toasts de estado: solo se avisa en errores. El
`filename`/`mime` se derivan del data URL, el **idioma** configurado se manda como
ISO-639-1 (Whisper confunde el idioma si autodetecta en clips cortos) y el error del
proveedor viaja en el `502` (no un genérico).

## Manos libres (conversacion por voz)

La consola tiene un boton **manos libres** (`#hands-free-btn`) que arma un loop
conversacional: **escucha -> envia -> espera la voz -> vuelve a escuchar**, como
hablando con una persona. Se **auto-activa al elegir el modo Voz** (y se apaga al
salir); el usuario puede prenderlo/apagarlo en cualquier modo.

- `createRecording` (`public/app.js`) acepta VAD por **silencio** (`silenceMs`),
  timeout sin voz (`noSpeechMs`) y tope duro (`maxMs`); el dictado manual sigue
  igual (sin esas opciones, no interviene).
- El reproductor global expone `whenAudioIdle()` (`playNextAudio`/`stopAudio`
  avisan al vaciarse la cola): el loop no vuelve a escuchar hasta que el asistente
  **termina de hablar**, para no transcribir su propia voz.
- En manos libres `narrar` **fuerza** la lectura de la respuesta final aunque la
  narracion este apagada en Ajustes, y salta el arranque y las
  herramientas (charla, no bitacora).
- Requiere transcripcion configurada (pestaña Transcripcion) y TTS activo (Voz).
  iOS en segundo plano congela los timers: no opera en background.
