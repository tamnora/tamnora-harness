// Deploy del relay PHP + consola estatica a harness.tamnora.com via FTPS.
//
// Lee credenciales de .deploy.env (gitignored; plantilla: .deploy.env.example):
//   DEPLOY_PROTOCOL=ftps|ftp · DEPLOY_HOST · DEPLOY_PORT · DEPLOY_USER ·
//   DEPLOY_PASS · DEPLOY_REMOTE (docroot del subdominio) · DEPLOY_INSECURE=1
//
// Sube:
//   <docroot>/index.php            — mailbox (relay/index.php)
//   <docroot>/console/*            — consola estatica (server/public) con el
//                                    shim `window.TAMNORA_RELAY` inyectado.
//
// Sin dependencias: usa curl (viene con Windows 10+/la mayoria de los unix),
// que soporta FTPS explicito.

import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(import.meta.url), '..', '..');
const relayDir = path.join(root, 'relay');
const publicDir = path.join(root, 'harness', 'packages', 'server', 'public');
const staging = path.join(root, '.relay-deploy-staging');

function loadEnv() {
  const out = {};
  try {
    for (const line of readFileSync(path.join(root, '.deploy.env'), 'utf8').split(/\r?\n/)) {
      const match = line.match(/^(DEPLOY_[A-Z_]+)=(.*)$/);
      if (match) out[match[1]] = match[2].trim();
    }
  } catch {
    console.error('No hay .deploy.env. Copia .deploy.env.example a .deploy.env y completalo.');
    process.exit(1);
  }
  return out;
}

const env = loadEnv();
const protocol = String(env.DEPLOY_PROTOCOL || 'ftps').toLowerCase();
const host = env.DEPLOY_HOST || 'ftp.tamnora.com';
const port = Number(env.DEPLOY_PORT || 21);
const remote = String(env.DEPLOY_REMOTE || '/').replace(/\/+$/, '');
const insecure = env.DEPLOY_INSECURE === '1' || env.DEPLOY_INSECURE === 'true';

if (!env.DEPLOY_USER || !env.DEPLOY_PASS) {
  console.error('Faltan DEPLOY_USER/DEPLOY_PASS en .deploy.env.');
  process.exit(1);
}
if (protocol !== 'ftps' && protocol !== 'ftp') {
  console.error(`DEPLOY_PROTOCOL "${protocol}" no soportado (ftps|ftp).`);
  process.exit(1);
}

// Staging: el index.html de la consola con el shim del relay inyectado.
rmSync(staging, { recursive: true, force: true });
mkdirSync(staging, { recursive: true });
const indexHtml = readFileSync(path.join(publicDir, 'index.html'), 'utf8').replace(
  /<script type="module" src="app\.js"><\/script>/,
  '<script>window.TAMNORA_RELAY = { base: \'../index.php\' };</script>\n    <script type="module" src="app.js"></script>'
);
if (!indexHtml.includes('TAMNORA_RELAY')) {
  console.error('No se pudo inyectar el shim TAMNORA_RELAY en index.html (marcador cambiado?).');
  process.exit(1);
}
writeFileSync(path.join(staging, 'index.html'), indexHtml);
for (const file of ['styles.css', 'app.js', 'markdown.js', 'runStream.js', 'reconcile.js', 'relayClient.js']) {
  copyFileSync(path.join(publicDir, file), path.join(staging, file));
}

const uploads = [
  { local: path.join(relayDir, 'index.php'), remoteDir: remote, remoteName: 'index.php' },
  { local: path.join(staging, 'index.html'), remoteDir: `${remote}/console`, remoteName: 'index.html' },
  { local: path.join(staging, 'styles.css'), remoteDir: `${remote}/console`, remoteName: 'styles.css' },
  { local: path.join(staging, 'app.js'), remoteDir: `${remote}/console`, remoteName: 'app.js' },
  { local: path.join(staging, 'markdown.js'), remoteDir: `${remote}/console`, remoteName: 'markdown.js' },
  { local: path.join(staging, 'runStream.js'), remoteDir: `${remote}/console`, remoteName: 'runStream.js' },
  { local: path.join(staging, 'reconcile.js'), remoteDir: `${remote}/console`, remoteName: 'reconcile.js' },
  { local: path.join(staging, 'relayClient.js'), remoteDir: `${remote}/console`, remoteName: 'relayClient.js' },
];

let failed = 0;
// curl de Windows usa schannel, que suele fallar (SEC_E_INVALID_TOKEN) contra
// algunos FTPS de cPanel. Preferimos un curl con OpenSSL: el de WSL o el de Git.
function findCurl() {
  const probe = (args) => {
    const result = spawnSync(args[0], args.slice(1), { encoding: 'utf8' });
    return result.status === 0 && /OpenSSL/i.test((result.stdout || '').split(/\r?\n/)[0] || '');
  };
  if (probe(['wsl', '-e', 'curl', '--version'])) {
    const toPath = (p) => path
      .resolve(p)
      .replace(/\\/g, '/')
      .replace(/^([A-Za-z]):/, (_, drive) => `/mnt/${drive.toLowerCase()}`);
    return { args: ['wsl', '-e', 'curl'], toPath };
  }
  for (const candidate of [
    'C:\\Program Files\\Git\\mingw64\\bin\\curl.exe',
    'C:\\Program Files (x86)\\Git\\mingw64\\bin\\curl.exe',
    'curl',
  ]) {
    if (probe([candidate, '--version'])) return { args: [candidate], toPath: (p) => p };
  }
  return { args: ['curl'], toPath: (p) => p };
}
const curl = findCurl();
if (curl.args[0] === 'curl') {
  console.warn('AVISO: no hay curl con OpenSSL (WSL ni Git); el de Windows (schannel) puede fallar contra cPanel.');
}
for (const upload of uploads) {
  // ftps:// haria TLS implicito desde laconexion; el puerto 21 de cPanel espera
  // AUTH TLS explicito: ftp:// + --ssl-reqd.
  const args = [
    ...(protocol === 'ftps' ? ['--ssl-reqd'] : []),
    '--ftp-create-dirs',
    '--user', `${env.DEPLOY_USER}:${env.DEPLOY_PASS}`,
    '-T', curl.toPath(upload.local),
    `ftp://${host}:${port}${upload.remoteDir}/${upload.remoteName}`,
  ];
  if (insecure) args.push('-k');
  console.log(`--> ${upload.remoteDir}/${upload.remoteName}`);
  const result = spawnSync(curl.args[0], [...curl.args.slice(1), ...args], { encoding: 'utf8' });
  if (result.status !== 0) {
    failed += 1;
    console.error(`    fallo (exit ${result.status})${result.stderr ? `: ${(result.stderr.trim().split(/\r?\n/).filter((line) => line.trim() && !/^% /.test(line)).pop()) || ''}` : ''}`);
  }
}

rmSync(staging, { recursive: true, force: true });

if (failed) {
  console.error(`\nDeploy incompleto: ${failed} archivo(s) fallaron.`);
  process.exit(1);
}
console.log('\nDeploy listo. Consola: https://harness.tamnora.com/console/ (pedira el token del bridge).');
