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
- **Tuneles publicos (legacy: tunnelmole / relay, se retiran en la proxima
  version)**: la URL es accesible desde Internet. Configura un **usuario** con
  **contrasena fuerte**; nunca expongas un server sin login. El tunnel reenvia
  por loopback, de modo que una vez autenticado se alcanza toda la consola:
  tratalo como acceso completo a tu maquina. Cierra el tunnel (`tamnora bridge
  --stop`) cuando no lo uses.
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

## Buenas practicas

- Mantene Node actualizado (`node:sqlite` requiere Node >= 22.5).
- No commitees `.env`, `tamnora.json`, bases `.db` ni `.npmrc`; estan en
  `.gitignore`.
- Rota cualquier credencial que se haya compartido en texto plano.
- Cierra el tunel (`tamnora bridge --stop`) cuando no lo uses.
