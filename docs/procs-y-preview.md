# Procesos de desarrollo y preview remoto

> Movido de `AGENTS.md`. Dev servers declarados, puertos, arranque endurecido y publicacion del preview por tailscale.

## Procesos de desarrollo (dev servers)

- **Declaracion por proyecto** (`<proyecto>/.tamnora/procs.json`): la pestaña
  **procs** de la consola no autodetecta nada; muestra **chips** con los procesos
  que el proyecto declara:

  ```jsonc
  { "processes": [
    { "label": "backend",  "dir": "backend",  "command": "node", "args": ["index.js"], "port": 3000 },
    { "label": "frontend", "dir": "frontend", "command": "npm",  "args": ["run", "dev"], "port": 5173 }
  ] }
  ```

  Se lee del **cwd de la sesion**, asi que aplica solo al proyecto seleccionado;
  `dir` es relativo a la raiz y **no puede salirse** de ella (`loadProjectProcs`
  descarta lo que quede afuera o no exista).
- **Ejecucion** (`server/src/lib/procs.js`): el archivo **no habilita** nada por
  si solo. Al arrancar, el binario pasa por la allowlist `processes.allow`
  (`ctx.procs.allows`; los chips no permitidos salen deshabilitados).
- **Puertos**: `GET /api/ports/:port` (estado + PIDs) y `POST /api/ports/kill`
  matan el proceso que escucha; en la consola son `/port <puerto>` y
  `/portkill <puerto>`.
- **Arranque endurecido**: `POST /api/procs/start` y `.../:id/stop` exigen
  **conexión local** aunque haya usuario configurado, y `args` se valida (lista,
  máximo 32, 1000 chars, sin NUL/saltos). En Windows, cuando el comando se lanza
  con shell, se rechazan los metacaracteres (`&`, `|`, `<`, `>`, `^`, `%`, `!` y
  comillas dobles), que era el vector de inyección.
- **Detener libera el puerto**: `stop()` mata el árbol *y* a quien escuche en el
  `port` declarado (`killPort`), porque un dev server con watcher
  (`npm start` → nodemon/`tsx watch`) lanza el hijo real con `detached` y ese
  nieto no cuelga del árbol del padre: sobrevivía a "detener" y el puerto seguía
  tomado. La respuesta trae `port`/`freed` y la consola lo muestra como **alerta**
  (`procs-alert`, verde) arriba de las cards, no en el span del `cwd`. Lo mismo
  vale para el **puerto ocupado** al arrancar (el `409` se ve como alerta roja).
  `close()` (al apagar el server) **no** toca puertos: sólo mata los hijos.
- **No se arranca dos veces lo mismo**: `start()` rechaza un proceso si ya hay uno
  corriendo en ese puerto, o si comando+args+carpeta son idénticos. La ruta
  distingue el caso: si el puerto lo ocupa un proceso del panel dice cuál y que lo
  detengas; si lo ocupa algo ajeno, sugiere `/portkill <puerto>`. El `409` también
  evita el `Port already in use` mudo del dev server.
- **Quitar de la lista**: `DELETE /api/procs/:id` saca un proceso **detenido**
  (uno corriendo devuelve 400): las filas muertas se acumulaban hasta reiniciar el
  server. La consola ofrece *quitar* por fila y *limpiar* para todas.
- **Proyecto visible**: cada proceso muestra el nombre del proyecto (último
  segmento de su `cwd`, con la ruta completa en el tooltip) y la card se arma en
  dos filas (comando + proyecto + estado arriba, acciones abajo) porque el panel
  del explorador es angosto. El estado vacío tiene su propio padding y ya no
  queda pegado a los bordes.

## Preview remoto (vista previa)

La pestaña **preview** embebe un dev server. Si la consola corre en la misma
maquina, `http://127.0.0.1:puerto` alcanza; si se accede **remoto** (tablet por
tailscale), ese loopback apunta al dispositivo, así que hay que publicar el puerto.

> Para mirar **un archivo** del workspace no hace falta dev server ni procs: el
> visor de archivos usa `POST /api/files/preview-inline` y el propio server sirve
> el HTML y sus assets bajo `/api/preview/:id/*` (`lib/previewFiles.js`, id
> aleatorio que vence a los 30 min). El dev server queda para lo que sí es una
> app (Vite, PHP, etc.).

- **Provider** (`tamnora.json` -> `preview`): `tailscale` (default; privado) o
  `none`. No hay proveedor publico.
- **Tailscale** (`startTailscalePreview`, `core/src/tunnel.js`): corre
  `tailscale serve --bg --https=<puerto del pool>` al puerto de dev y devuelve
  `https://<dns>:<puerto>`. El pool es `preview.tailscalePorts` (default
  **`[8443, 10000]`**; `tailscalePort` se sigue aceptando) y **443 queda
  reservado** al `serve` de la consola: publicar el preview en 443 pisaria el
  bridge. Cada puerto local usa un puerto HTTPS distinto, asi que se pueden
  tener **varios dev servers expuestos a la vez**. El `stop` es **puntual**
  (`stopTailscalePreview` → `tailscale serve --https=<p> off`): un `serve reset`
  borraria tambien el bridge. Ningun stop usa `serve reset`: `tamnora bridge
  --stop` apaga solo el handler de la consola (`stopTailscaleServe` →
  `tailscale serve --https=443 off`) y deja los previews vivos. El provider
  tailscale entra por loopback, asi que los guards locales (`localOk`) siguen
  confiando.
- **Puerto que no escucha en 127.0.0.1**: `tailscale serve` solo proxya a
  `http://127.0.0.1`, asi que antes de publicar se prueba el puerto de verdad
  (`probeLocalPort`, `core/src/procs/kill.js`, un `net.connect` de 500 ms) y se
  responde un 502 que dice qué hacer. Sin esto un dev server en `::1` (default de
  `localhost` en Node/Vite) o en la IP de la LAN publicaba un tunel que daba 502
  recien al navegar.
- **Endpoints** (`server/src/routes/preview.js`): `GET /api/preview` (lista
  `tunnels` + `tunnel` por compatibilidad), `POST /api/preview/tunnel { port,
  provider }` (idempotente por puerto; `409` si no queda puerto libre del pool) y
  `DELETE /api/preview/tunnel?port=<local>` (sin `port` cierra todos; `404` si
  ese puerto no tiene tunel). Los tuneles se guardan en `<casa>/previews.json` y
  al arrancar se **reconcilian** contra `serve status --json`
  (`parseServeStatus`): los handlers de tailscale sobreviven al server, y sin
  esto quedaban huerfanos (la consola ya no los veia ni podia cerrarlos).
  `POST`/`DELETE` piden conexion local (o sesion si hay usuario); remoto solo se
  pueden exponer puertos de procesos activos.
- **Consola**: el boton **tunel** abre el acceso remoto al puerto del input y
  **cerrar** cierra todos; los tuneles activos salen como chips (`:8443 → 5173`)
  sobre el iframe, con su `×`, y como fila en la pestaña **procs** con *detener*.
  El boton **↗** abre la vista previa en una pestaña nueva. **abrir** (y Enter)
  traducen un loopback a tunel cuando la consola corre en **otro dispositivo**
  (`isLocalHost`/`localPortOf`): antes cargaba `127.0.0.1` tal cual y el iframe
  quedaba en blanco sin aviso. Lo mismo al restaurar: una URL de loopback
  guardada desde la tablet no se recarga, se pide tocarla con *tunel*. La URL y
  el tamaño elegido se persisten en `localStorage`; el boton *preview* de un
  proc, y `preview_url` cuando la URL es local, abren por tailscale si la consola
  es remota.
