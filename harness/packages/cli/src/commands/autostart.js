import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { homeDir, setHome } from '../../../core/src/index.js';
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
  return path.join(os.homedir(), '.config', 'systemd', 'user', 'tamnora.service');
}

function psQuote(s) {
  return `'${String(s).replace(/'/g, "''")}'`;
}

function vbsStr(s) {
  return `"${String(s).replace(/"/g, '""')}"`;
}

export async function autostartCommand(argv) {
  const { positionals, values } = parse(argv, OPTIONS);
  if (values.help) {
    console.log('Uso: tamnora autostart install|remove [--home <path>]\n\nInstala/quita el arranque automatico del server.');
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
  const homeArg = process.env.TAMNORA_HOME || values.home ? ` --home "${homeDir()}"` : '';
  const workdir = os.homedir();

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
    console.log(removed ? `autostart quitado: ${target}` : 'no habia autostart instalado.');
    return 0;
  }

  mkdirSync(path.dirname(target), { recursive: true });

  if (process.platform === 'win32') {
    // Lanzador oculto: wscript.exe corre un .vbs que abre node sin consola.
    const wscript = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe');
    const vbsPath = path.join(homeDir(), 'autostart.vbs');
    const vbsCmd = `"${node}" "${bin}" server --start${homeArg}`;
    const vbs = ['Set sh = CreateObject("WScript.Shell")', `sh.Run ${vbsStr(vbsCmd)}, 0, False`, ''].join('\r\n');
    writeFileSync(vbsPath, vbs);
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
    console.log(`  (arranca \`tamnora server --start\` en ${workdir})`);
    return 0;
  }

  if (process.platform === 'darwin') {
    const plist =
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
      '<plist version="1.0"><dict>' +
      '<key>Label</key><string>net.tamnora.server</string>' +
      '<key>ProgramArguments</key><array>' +
      `<string>${node}</string><string>${bin}</string>` +
      '<string>server</string><string>--stream</string>' +
      (process.env.TAMNORA_HOME ? `<string>--home</string><string>${homeDir()}</string>` : '') +
      '</array>' +
      `<key>WorkingDirectory</key><string>${workdir}</string>` +
      '<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>' +
      '</dict></plist>\n';
    writeFileSync(target, plist);
  } else {
    const unit =
      '[Unit]\nDescription=Tamnora Harness\nAfter=network-online.target\n\n' +
      '[Service]\nType=simple\n' +
      `ExecStart=${node} ${bin} server --stream${homeArg}\n` +
      `WorkingDirectory=${workdir}\nRestart=on-failure\n\n` +
      '[Install]\nWantedBy=default.target\n';
    writeFileSync(target, unit);
    spawnSync('systemctl', ['--user', 'daemon-reload'], { windowsHide: true });
    spawnSync('systemctl', ['--user', 'enable', '--now', 'tamnora.service'], { windowsHide: true });
  }
  console.log(`autostart instalado: ${target}`);
  console.log(`  (arranca \`tamnora server\` en ${workdir})`);
  return 0;
}
