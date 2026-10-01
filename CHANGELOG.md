# Changelog

Todos los cambios relevantes de este proyecto se documentan en este archivo.

El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/)
y el proyecto usa [Versionado Semantico](https://semver.org/lang/es/).

## [Unreleased]

### Arreglado

- La consola en Windows fuerza UTF-8 (`chcp 65001`) al arrancar, para que no se
  pierdan acentos ni la ñ. Nuevo `document.md` con la referencia completa.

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
