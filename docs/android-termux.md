# Android (Termux) — el harness corriendo en la tablet

El harness corre **en la tablet**, sin servidor en otra maquina: Termux trae Node
para Android (`nodejs-lts`, hoy 24.24.0) y el server escucha en `127.0.0.1`. No
hace falta PC ni tunel.

## Paso a paso (tablet nueva)

### 1. Termux

- Instalar **Termux** desde [F-Droid](https://f-droid.org/packages/com.termux/) (o
  los APK de los releases de GitHub). **No** desde Play Store: esa version esta
  abandonada.
- El cartel de F-Droid *«la actualizacion automatica no esta disponible porque esta
  aplicacion se creo para una version antigua de Android»* es benigno: Termux
  declara `targetSdkVersion=28` a proposito. Se instala igual; las actualizaciones
  se hacen a mano en F-Droid.
- Si se quiere **arranque automatico**, instalar tambien el complemento
  **Termux:Boot** (F-Droid).
- Elegir **una sola via** de instalacion (F-Droid o APK de GitHub): las firmas son
  distintas y una no se actualiza sobre la otra.

### 2. Preparar Termux

```bash
termux-setup-storage        # aceptar el permiso de almacenamiento
pkg update -y && pkg upgrade -y
```

### 3. Instalar Tamnora

```bash
curl -fsSL https://raw.githubusercontent.com/tamnora/tamnora-harness/main/harness/scripts/install-termux.sh | sh
```

El script (`harness/scripts/install-termux.sh`, idempotente) instala `nodejs-lts`,
`git` y **`openssl`**, verifica el piso de Node con un `node -e` (>= 22.13, por
`node:sqlite`), corre `npm i -g @danieltmn/tamnora` y termina con `tamnora doctor`.

> **`openssl` no es opcional**: `nodejs-lts` enlaza contra `libcrypto` y sin ese
> paquete el binario falla con
> `CANNOT LINK EXECUTABLE "node": library "libcrypto.so.4" not found`.
> Si ya estaba instalado a medias: `pkg install openssl` o `pkg reinstall openssl
> openssl3` y `pkg reinstall nodejs-lts`.

### 4. Verificar

```bash
tamnora doctor
```

Esperado: `OK Node 24.x`, `FALTA casa` (se crea en el paso 6), `OK puerto 4517`,
`FALTA proveedor activo`.

### 5. Traer la configuracion de otra maquina (opcional)

En la maquina de origen:

```bash
tamnora config export tamnora-config.json --with-secrets
```

Pasar el archivo a la tablet (cable -> `Descargas`) y en Termux:

```bash
cp /sdcard/Download/tamnora-config.json ~/ && cd ~
tamnora config import tamnora-config.json --dry-run   # simulacro
tamnora config import tamnora-config.json
rm tamnora-config.json                                # lleva las API keys en texto plano
```

Viajan `app.json` (perfil, apariencia, canales), proveedores y ajustes. **No**
viajan sesiones, historial, MCP servers ni tareas programadas.

### 6. Arrancar y abrir la consola

```bash
tamnora server --init
```

Y en el **Chrome de la tablet**: `http://127.0.0.1:4517` -> menu ⋮ -> **Instalar
app**. Es origen seguro, asi que la consola se instala como app; el nombre del icono
se cambia en Ajustes -> **Apariencia** -> *nombre de la app*.

### 7. Opcionales

```bash
pkg install x11-repo chromium      # navegador headless: screenshot / console_errors / PDF
tamnora autostart install          # deja ~/.termux/boot/tamnora.sh (requiere Termux:Boot)
```

Para el autostart, ademas: Ajustes de Android -> Bateria -> Termux -> **sin
restricciones** (si no, Doze congela el proceso).

## Que cambia en el codigo para Android

| Pieza | Que hace |
|---|---|
| `core/src/open.js` (`openerFor`) | en `android` el abridor es `termux-open-url`; `tamnora server --web` abre Chrome |
| `core/src/browser/index.js` (`browserCandidates`) | busca el `chromium` de Termux en `$PREFIX/bin` y lo lanza con `--no-sandbox --disable-dev-shm-usage` |
| `cli/src/commands/autostart.js` (`autostartPath`, `termuxBootScript`) | `~/.termux/boot/tamnora.sh` (`termux-wake-lock` + `server --stream`, chmod 700); el bridge no tiene entrada en Android |
| `core/src/config/home.js` | sin rama propia: cae a `$HOME/.config/tamnora` (Termux) |

## Limites de Android

- **Acceso remoto (`tamnora bridge`)**: no funciona. `core/src/tunnel.js` ejecuta el
  binario `tailscale ... serve` y la app de Tailscale de Android no lo trae. Para
  entrar desde otra maquina, `tamnora server --host 0.0.0.0` y la IP del tailnet:
  HTTP plano, sin PWA (la guarda de `Host` acepta IP literal).
- **Casa separada**: `$HOME/.config/tamnora` en Termux es otra base SQLite, con sus
  propias API keys; por eso el export/import del paso 5.
- **Procesos en segundo plano**: Android 12+ mata procesos hijos (el daemon que
  lanza `tamnora server --start`). Usar el autostart con Termux:Boot o dejar Termux
  abierto con `tamnora serve` en primer plano.
- **Sin systemd**: `tamnora autostart` tiene rama Android; el resto de Linux no
  aplica.

## Estado de la verificacion

Probado en una tablet real (2026-12-26): el script, `tamnora server --init` y la
consola en Chrome. **Sin confirmar todavia**: que el `chromium` de Termux levante
headless con CDP (`screenshot`/`console_errors`) y el arranque con Termux:Boot.
