# Seguridad

## Reportar una vulnerabilidad

No abras un issue publico para vulnerabilidades. Escribi a **security@tamnora.com**
con: descripcion, pasos para reproducir, impacto y version afectada. Respondemos
dentro de 72 horas.

## Modelo de amenaza

Tamnora es un harness **local**: corre en tu maquina y, por defecto, escucha en
`127.0.0.1`. Ejecuta comandos y escribe archivos dentro del workspace que elijas,
asi que se lo debe tratar como codigo con acceso a tu usuario.

- **Local (loopback)**: quien ya tiene tu sesion de usuario ya puede correr
  comandos; el server no agrega una barrera adicional mas alla del login.
- **Acceso remoto por Tailscale (recomendado)**: `tailscale serve` publica el
  server **solo dentro de tu tailnet** y reenvia por loopback. No hay exposicion
  publica; quien accede es uno de tus dispositivos. Aun asi configura un
  **usuario** con contrasena fuerte (defensa en profundidad). Como entra por
  loopback, una vez autenticado se alcanza toda la consola y las tools
  (explorador de archivos, shell, git): tratalo como acceso completo a tu PC.
- **Sin tuneles publicos**: las versiones anteriores usaban tunnelmole y un relay
  propio para exponer la consola desde Internet. Se retiraron por completo; el
  acceso remoto es solo por Tailscale, que no expone nada a Internet.
- **Credenciales**: las API keys de proveedores se guardan en la base SQLite de
  la casa local (fuera del repo) **en texto plano**; protege el archivo con los
  permisos del sistema. Para no persistirlas, usa `"apiKey": "env:VAR"` y
  define la variable en el entorno. Nunca se commitean y se devuelven
  enmascaradas al cliente (`apiKeyHint`).
- **Servidores MCP**: tratalos como codigo de terceros. Los MCP stdio **no heredan
  `process.env`** por defecto: solo reciben un baseline minimo mas el `env` que
  declares (`"env": { "TOKEN": "env:TOKEN" }`); `inheritEnv: true` es solo para
  servidores de confianza. Un tool tipo `get-env` no puede leer tus secretos del
  shell, y los resultados MCP se **redactan** (`redactSecrets`) por si devuelven un
  token. No pases credenciales en los argumentos de las tools: van por `env`.
- **Hooks y plugins**: son **opt-in explicito**. Solo se ejecutan los modulos
  `.mjs` cuyos patrones declares en `hooks[]`/`plugins[]` de `tamnora.json` o en los
  patrones por proyecto guardados en la base; la
  presencia de `.tamnora/hooks` o `.tamnora/plugins` en un proyecto **no** ejecuta
  nada. Aun asi, un hook/plugin corre con tus privilegios: revisalo antes de
  declararlo.
- **Instalacion autonoma**: el agente puede **instalar y crear** herramientas
  (MCPs, skills, plugins, subagentes y hooks) cuando le faltan. Todo eso pasa por
  el control de permisos (`ask` por default) y lo podes preaprobar o bloquear por
  tool desde Ajustes → Agente (con comodines: `"mcp__*": "deny"`). Como un MCP o
  un plugin **ejecutan codigo con tus privilegios**, conviene dejar las
  instalaciones en `ask` (o denegar las que no te interesen) y revisar el alcance:
  un servidor MCP puede quedar **global** (vale para todos tus proyectos) o de
  **un proyecto** (`scope: "project"`), que es lo mas cerrado.
- **Salidas HTTP**: `fetch_url`, `screenshot` y `console_errors` bloquean loopback,
  redes privadas, link-local, CGNAT y rangos IPv6 internos (incluido
  IPv4-mapped), y **revalidan el host en cada redirect**. `preview_url` es la
  excepcion a proposito: abre URLs locales en el panel de vista previa de la
  consola.
- **Procesos de dev**: `POST /api/procs/start` solo acepta conexiones locales,
  pasa por la allowlist `processes.allow` y valida los argumentos; en Windows no
  se permiten metacaracteres del shell.
- **Tools locales y `bash`**: `bash` corre en tu maquina como tu usuario, asi que
  hay un piso de seguridad que **no se puede saltear** ni con `bash: "allow"` ni
  con `--yes`: los comandos catastroficos (`rm -rf /`/`~`, fork bomb, `mkfs`,
  `dd of=/dev/`, formatear/borrar una unidad) quedan **denegados**, y los
  irreversibles (`rm -rf *`/`.`, `git push --force`, `git reset --hard`,
  `git clean -f`) al menos `ask`. Ademas el shell y los `git` locales **no heredan**
  las variables con nombre de credencial (`scrubEnv` quita `*_API_KEY`, `*_TOKEN`,
  `*PASSWORD`, ...), asi que `env`/`printenv` no filtran tus claves del proceso.

## Buenas practicas

- Mantene Node actualizado (`node:sqlite` requiere Node >= 22.13).
- No commitees `.env`, `tamnora.json`, bases `.db` ni `.npmrc`; estan en
  `.gitignore`.
- Rota cualquier credencial que se haya compartido en texto plano.
- Cierra el tunel (`tamnora bridge --stop`) cuando no lo uses.
