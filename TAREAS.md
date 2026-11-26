# TAREAS

## Pendientes

- [x] Terminar de leer `cli/src/commands/server.js` y `cli/src/commands/bridge.js` para describir con exactitud flags y flujo (URL + QR, Tailscale).
  - Leídos completos (server.js 322 líneas, bridge.js 256) más `core/src/tunnel.js` y `cli/src/lib/qr.js`.
  - `server`: `--init` | `--stop` | `--reload` | `--status` | `--logs [-f/--follow]` | `--stream`/`--foreground`; opciones `--port` (4517), `--host` (127.0.0.1), `--dir`, `--home`, `--force`, `--open` (opt-in), `-y/--yes`. En segundo plano hace `spawnDetached` del mismo bin con `--stream` y escribe `runtime.json` + `.tamnora.pid`; espera el arranque 30 s (tick 400 ms) y si falla muestra las últimas 8 líneas del log. `--open` viaja al hijo porque el hijo es quien hace `listen()`.
  - `bridge`: `--start` (default) | `--reload` | `--stop` | `--status` | `--foreground`; opciones `--tunnel <provider>` (`tailscale`/`ts`, default de `app.tunnel.provider`), `--port`, `--home`, `--insecure`, `--verbose`. Valida provider ≠ `none`, exige usuario configurado (salvo `--insecure`), hace `probeTailscale` y lanza el hijo con `TAMNORA_BRIDGE_CHILD` (espera 90 s).
  - Flujo de URL: `tailscale status --json` → `DNSName` → `tailscale serve --bg http://127.0.0.1:<port>` (fallback `serve --bg <port>`) → `https://<dnsName>` (sin `:443`). El QR (`qrTerminal(url, 2)`, medios bloques) lo imprime solo el hijo en primer plano, o sea `--start`/`--reload`, no `--status`.
  - Detener es puntual: `tailscale serve --https=443 off`, no `serve reset` (borraría los handlers de preview en 8443/10000).
- [ ] Diseñar la mejora del agente autónomo que no se detenga hasta lograr el objetivo: criterio de éxito verificable, checkpoints, reintentos con backoff, presupuestos y escalado a humano cuando no progresa.
- [ ] Actualizar `index.html`, `caracteristicas.html`, `documentacion.html` y `dashboard.html` con server/bridge como protagonistas y una sección de mejoras futuras.
- [x] Resolver la discrepancia entre la doc de multi-túnel y la implementación de un solo túnel (o ajustar el texto o implementar el mapa `port -> httpsPort`).
  - Verificado: `harness/packages/server/src/routes/preview.js` ya implementa el mapa `port -> httpsPort` (`Map` por puerto local, pool `[8443, 10000]`, persistido en `<casa>/previews.json`). `server/test/preview.test.js` prueba dos túneles conviviendo. La doc de `caracteristicas.html` coincide con el código.
- [ ] Verificar las cifras (tools, proveedores, secciones) antes de dejarlas en el sitio.
