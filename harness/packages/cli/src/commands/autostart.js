import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { homeDir, readApp, setHome } from '../../../core/src/index.js';
import { parse } from '../lib/util.js';

const ICON_PATH = fileURLToPath(new URL('../../../server/public/icons/tamnora.ico', import.meta.url));

const OPTIONS = { home: { type: 'string' }, help: { type: 'boolean', short: 'h' } };

export function autostartPath() {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'Tamnora.lnk');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'LaunchAgents', 'net.tamnora.server.plist');
  }
  // Android (Termux): los scripts de `~/.termux/boot/` los corre el complemento Termux:Boot.
  if (process.platform === 'android') {
    return path.join(os.homedir(), '.termux', 'boot', 'tamnora.sh');
  }
  return path.join(os.homedir(), '.config', 'systemd', 'user', 'tamnora.service');
}

/**
 * Entrada del acceso remoto (bridge) en el arranque automatico. En Windows va
 * dentro del mismo `.vbs` que el server (dos `sh.Run`), asi que ahi no hay
 * archivo aparte: devuelve null.
 */
export function bridgeAutostartPath() {
  if (process.platform === 'win32') return null;
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'LaunchAgents', 'net.tamnora.bridge.plist');
  }
  // En Android no hay `tailscale serve` (el bridge necesita el binario): no hay entrada.
  if (process.platform === 'android') return null;
  return path.join(os.homedir(), '.config', 'systemd', 'user', 'tamnora-bridge.service');
}

/** El acceso remoto esta habilitado salvo `tunnel.provider: "none"` en la casa. */
export function remoteAccessEnabled(app = readApp()) {
  return String(app?.tunnel?.provider ?? 'tailscale').toLowerCase() !== 'none';
}

function psQuote(s) {
  return `'${String(s).replace(/'/g, "''")}'`;
}

function vbsStr(s) {
  return `"${String(s).replace(/"/g, '""')}"`;
}

/** Contenido del `.vbs` (Windows): el server y, si corresponde, el acceso remoto. */
export function launcherVbs({ node, bin, homeArg = '', bridge = true }) {
  const run = (cmd) => `sh.Run ${vbsStr(cmd)}, 0, False`;
  const lines = ['Set sh = CreateObject("WScript.Shell")', run(`"${node}" "${bin}" server --start${homeArg}`)];
  if (bridge) lines.push(run(`"${node}" "${bin}" bridge --start${homeArg}`));
  lines.push('');
  return lines.join('\r\n');
}

/** LaunchAgent de macOS: corre `args` en primer plano y lo mantiene vivo. */
export function launchAgentPlist({ label, args, workdir }) {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
    '<plist version="1.0"><dict>' +
    `<key>Label</key><string>${label}</string>` +
    '<key>ProgramArguments</key><array>' +
    args.map((arg) => `<string>${arg}</string>`).join('') +
    '</array>' +
    `<key>WorkingDirectory</key><string>${workdir}</string>` +
    '<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>' +
    '</dict></plist>\n'
  );
}

/** Unit de systemd --user (Linux). `restartSec` es la espera entre reintentos. */
export function systemdUnit({ description, execStart, workdir, restartSec = 0 }) {
  return (
    `[Unit]\nDescription=${description}\nAfter=network-online.target\n\n` +
    '[Service]\nType=simple\n' +
    `ExecStart=${execStart}\n` +
    `WorkingDirectory=${workdir}\nRestart=on-failure\n` +
    (restartSec ? `RestartSec=${restartSec}\n` : '') +
    '\n[Install]\nWantedBy=default.target\n'
  );
}

/**
 * Script de arranque para Termux:Boot (Android): corre el server en primer plano y
 * mantiene el lock de CPU, si no Doze lo congela. Termux:Boot ejecuta `*.sh` de
 * `~/.termux/boot/` al iniciar el dispositivo.
 */
export function termuxBootScript({ node, bin, homeArg = '' }) {
  return (
    '#!/data/data/com.termux/files/usr/bin/sh\n' +
    'termux-wake-lock\n' +
    `${node} ${bin} server --stream${homeArg}\n`
  );
}

function readText(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

export async function autostartCommand(argv) {
  const { positionals, values } = parse(argv, OPTIONS);
  if (values.help) {
    console.log(
      'Uso: tamnora autostart install|remove [--home <path>]\n\n' +
        'Instala/quita el arranque automatico del server y, si el acceso remoto esta\n' +
        'habilitado (`tunnel.provider`), tambien el del bridge.'
    );
    return 0;
  }
  if (values.home) setHome(values.home);
  const action = String(positionals[0] || '').toLowerCase();
  if (action === 'status' || action === 'show') {
    const target = autostartPath();
    const instalado = existsSync(target);
    console.log(`autostart (${process.platform}): ${instalado ? 'instalado' : 'no instalado'}`);
    if (instalado) {
      console.log(`  entrada: ${target}`);
      const vbs = path.join(homeDir(), 'autostart.vbs');
      if (existsSync(vbs)) console.log(`  lanzador: ${vbs}`);
      const remoto = bridgeAutostartPath();
      // En Windows el bridge viaja en el mismo `.vbs`: esa linea dice si esta.
      const conRemoto = remoto ? existsSync(remoto) : / bridge --start/.test(readText(vbs));
      console.log(`  acceso remoto: ${conRemoto ? remoto || 'en el lanzador (mismo .vbs)' : 'no'}`);
      console.log(`  casa: ${homeDir()}`);
    } else {
      console.log('  activalo con: tamnora autostart install');
    }
    return 0;
  }
  if (action !== 'install' && action !== 'remove') {
    console.error('Uso: tamnora autostart install|remove|status [--home <path>]');
    return 1;
  }

  const bin = process.argv[1];
  const node = process.execPath;
  const target = autostartPath();
  const remoto = bridgeAutostartPath();
  const homeArg = process.env.TAMNORA_HOME || values.home ? ` --home "${homeDir()}"` : '';
  const workdir = os.homedir();
  // Con el acceso remoto apagado no se instala nada del bridge.
  const conRemoto = remoteAccessEnabled();

  if (action === 'remove') {
    let removed = false;
    try {
      unlinkSync(target);
      removed = true;
    } catch {
      /* no estaba */
    }
    try {
      unlinkSync(path.join(homeDir(), 'autostart.vbs'));
    } catch {
      /* nada */
    }
    if (remoto) {
      try {
        unlinkSync(remoto);
      } catch {
        /* nada */
      }
    }
    console.log(removed ? `autostart quitado: ${target}` : 'no habia autostart instalado.');
    return 0;
  }

  mkdirSync(path.dirname(target), { recursive: true });
  if (remoto) mkdirSync(path.dirname(remoto), { recursive: true });
  if (remoto && !conRemoto) {
    // Se apago el acceso remoto: no dejar colgada la entrada vieja del bridge.
    try {
      unlinkSync(remoto);
    } catch {
      /* nada */
    }
  }

  if (process.platform === 'win32') {
    // Lanzador oculto: wscript.exe corre un .vbs que abre node sin consola.
    const wscript = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe');
    const vbsPath = path.join(homeDir(), 'autostart.vbs');
    writeFileSync(vbsPath, launcherVbs({ node, bin, homeArg, bridge: conRemoto }));
    const ps = [
      '$ws = New-Object -ComObject WScript.Shell;',
      `$sc = $ws.CreateShortcut(${psQuote(target)});`,
      `$sc.TargetPath = ${psQuote(wscript)};`,
      `$sc.Arguments = ${psQuote(`"${vbsPath}"`)};`,
      `$sc.WorkingDirectory = ${psQuote(workdir)};`,
      existsSync(ICON_PATH) ? `$sc.IconLocation = ${psQuote(ICON_PATH)};` : '',
      '$sc.WindowStyle = 1;',
      '$sc.Save();',
    ].join(' ');
    const r = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) {
      console.error(`No se pudo crear el acceso directo: ${(r.stderr || '').trim()}`);
      return 1;
    }
    console.log(`autostart instalado: ${target}`);
    console.log(`  (arranca \`tamnora server --start\`${conRemoto ? ' y el acceso remoto (bridge)' : ''} en ${workdir})`);
    return 0;
  }

  if (process.platform === 'darwin') {
    const homeFlag = process.env.TAMNORA_HOME ? ['--home', homeDir()] : [];
    const serverArgs = [node, bin, 'server', '--stream', ...homeFlag];
    writeFileSync(target, launchAgentPlist({ label: 'net.tamnora.server', args: serverArgs, workdir }));
    if (conRemoto && remoto) {
      const bridgeArgs = [node, bin, 'bridge', '--stream', ...homeFlag];
      writeFileSync(remoto, launchAgentPlist({ label: 'net.tamnora.bridge', args: bridgeArgs, workdir }));
    }
  } else if (process.platform === 'android') {
    writeFileSync(target, termuxBootScript({ node, bin, homeArg }));
    // Termux:Boot solo corre los scripts ejecutables.
    chmodSync(target, 0o700);
    console.log(`autostart instalado: ${target}`);
    console.log('  (requiere el complemento Termux:Boot para correr al iniciar Android)');
    return 0;
  } else {
    writeFileSync(
      target,
      systemdUnit({ description: 'Tamnora Harness', execStart: `${node} ${bin} server --stream${homeArg}`, workdir })
    );
    if (conRemoto && remoto) {
      writeFileSync(
        remoto,
        systemdUnit({
          description: 'Tamnora Harness (acceso remoto)',
          execStart: `${node} ${bin} bridge --stream${homeArg}`,
          workdir,
          // Si Tailscale todavia no esta conectado en el boot, no reintentar en bucle.
          restartSec: 30,
        })
      );
    }
    spawnSync('systemctl', ['--user', 'daemon-reload'], { windowsHide: true });
    spawnSync('systemctl', ['--user', 'enable', '--now', 'tamnora.service'], { windowsHide: true });
    if (conRemoto && remoto) {
      spawnSync('systemctl', ['--user', 'enable', '--now', 'tamnora-bridge.service'], { windowsHide: true });
    }
  }
  console.log(`autostart instalado: ${target}`);
  console.log(`  (arranca \`tamnora server\`${conRemoto ? ' y el acceso remoto (bridge)' : ''} en ${workdir})`);
  return 0;
}
