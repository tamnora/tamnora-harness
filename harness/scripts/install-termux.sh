#!/data/data/com.termux/files/usr/bin/sh
# Instalacion de Tamnora Harness en Termux (Android) en un solo paso.
#
#   curl -fsSL https://raw.githubusercontent.com/tamnora/tamnora-harness/main/harness/scripts/install-termux.sh | sh
#
# Idempotente: se puede volver a correr para actualizar los paquetes y el harness.
set -eu

if ! command -v pkg >/dev/null 2>&1; then
  echo "Este instalador es para Termux (Android): no encontre el comando 'pkg'."
  echo "En Windows/macOS/Linux usa: npm i -g @danieltmn/tamnora"
  exit 1
fi

echo "==> Actualizando los paquetes de Termux..."
pkg update -y >/dev/null 2>&1 || true
pkg upgrade -y || true

# openssl va aparte a proposito: nodejs-lts enlaza contra libcrypto y, si el
# paquete no quedo instalado, el binario falla con "library libcrypto.so.N not found".
echo "==> Instalando Node LTS, git y OpenSSL..."
pkg install -y nodejs-lts git openssl

echo "==> Verificando Node..."
node -v
node -e '
const [mayor, menor] = process.versions.node.split(".").map(Number);
if (mayor < 22 || (mayor === 22 && menor < 13)) {
  console.error("Node " + process.versions.node + " es anterior a 22.13 (hace falta node:sqlite).");
  process.exit(1);
}
'

echo "==> Instalando Tamnora Harness..."
npm i -g @danieltmn/tamnora

echo "==> Verificando la instalacion..."
tamnora doctor || true

cat <<'FIN'

Listo. Para arrancar la consola:

  tamnora server --init

Despues abri en el Chrome de la tablet:

  http://127.0.0.1:4517

Opcionales:
  pkg install x11-repo chromium     # navegador headless (tools screenshot / console_errors)
  tamnora autostart install         # arranque automatico (requiere el complemento Termux:Boot)
FIN
