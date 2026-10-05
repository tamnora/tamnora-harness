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
- **Acceso remoto por tunel (tunnelmole)**: la URL publica es accesible desde
  Internet. Es obligatorio (a) una passphrase fuerte, (b) login real en toda la
  API, (c) limite de intentos y (d) restringir el picker de carpetas a roots
  permitidos. Nunca expongas un server sin passphrase.
- **Credenciales**: las API keys de proveedores se guardan en la casa local del
  usuario (fuera del repo) y se cifran con una clave derivada de la passphrase.
  Nunca se commitean y se devuelven enmascaradas al cliente.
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
