// Arranque automatico: el lanzador levanta el server y, si el acceso remoto
// esta habilitado, tambien el bridge (tailscale).
//
// Se prueban los generadores del contenido (`.vbs`, LaunchAgent, unit de
// systemd): instalar de verdad escribe en el Startup de la maquina.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launchAgentPlist, launcherVbs, remoteAccessEnabled, systemdUnit } from '../src/commands/autostart.js';

const NODE = 'C:\\Program Files\\nodejs\\node.exe';
const BIN = 'C:\\tamnora\\bin\\tamnora.mjs';

test('launcherVbs lanza el server y el bridge', () => {
  const vbs = launcherVbs({ node: NODE, bin: BIN, homeArg: ' --home "C:\\casa"', bridge: true });
  const corridas = vbs.split('\r\n').filter((linea) => linea.startsWith('sh.Run'));
  assert.equal(corridas.length, 2, `dos lineas de arranque:\n${vbs}`);
  assert.match(corridas[0], /server --start --home/, 'primero el server');
  assert.match(corridas[1], /bridge --start --home/, 'despues el acceso remoto');
  // Sin ventana y sin esperar: los dos comandos se lanzan ocultos.
  for (const linea of corridas) assert.match(linea, /, 0, False$/);
});

test('launcherVbs sin acceso remoto solo lanza el server', () => {
  const vbs = launcherVbs({ node: NODE, bin: BIN, bridge: false });
  assert.match(vbs, /server --start/);
  assert.doesNotMatch(vbs, /bridge/, 'con el acceso remoto apagado no se instala el bridge');
});

test('el LaunchAgent del bridge corre `bridge --stream`', () => {
  const plist = launchAgentPlist({
    label: 'net.tamnora.bridge',
    args: ['/usr/bin/node', '/casa/tamnora.mjs', 'bridge', '--stream'],
    workdir: '/Users/tamnora',
  });
  assert.match(plist, /<key>Label<\/key><string>net\.tamnora\.bridge<\/string>/);
  assert.match(plist, /<string>bridge<\/string><string>--stream<\/string>/);
  assert.match(plist, /<key>RunAtLoad<\/key><true\/>/);
});

test('la unit del server no cambia y la del bridge espera entre reintentos', () => {
  const server = systemdUnit({
    description: 'Tamnora Harness',
    execStart: '/usr/bin/node /casa/tamnora.mjs server --stream',
    workdir: '/home/tamnora',
  });
  assert.equal(
    server,
    '[Unit]\nDescription=Tamnora Harness\nAfter=network-online.target\n\n' +
      '[Service]\nType=simple\n' +
      'ExecStart=/usr/bin/node /casa/tamnora.mjs server --stream\n' +
      'WorkingDirectory=/home/tamnora\nRestart=on-failure\n' +
      '\n[Install]\nWantedBy=default.target\n'
  );
  const bridge = systemdUnit({
    description: 'Tamnora Harness (acceso remoto)',
    execStart: '/usr/bin/node /casa/tamnora.mjs bridge --stream',
    workdir: '/home/tamnora',
    restartSec: 30,
  });
  assert.match(bridge, /ExecStart=\/usr\/bin\/node \/casa\/tamnora\.mjs bridge --stream\n/);
  assert.match(bridge, /RestartSec=30\n/, 'si Tailscale no esta listo en el boot, no reintenta en bucle');
});

test('remoteAccessEnabled respeta tunnel.provider none', () => {
  assert.equal(remoteAccessEnabled({ tunnel: { provider: 'none' } }), false);
  assert.equal(remoteAccessEnabled({ tunnel: { provider: 'tailscale' } }), true);
  assert.equal(remoteAccessEnabled({ tunnel: { provider: 'ts' } }), true);
  assert.equal(remoteAccessEnabled({}), true, 'sin config, el provider default es tailscale');
});
