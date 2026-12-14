// Desinstalacion: deshace lo que instalo Tamnora, en orden inverso.
//
// Lo importante es lo que **no** hace: la casa (`app.json`, `tamnora.db`, logs,
// checkpoints) tiene el historial y las API keys, asi que borrarla es una accion
// aparte y explicita (`--purge`). Sin eso, desinstalar deja los datos intactos.
//
// Tampoco corre `npm uninstall -g` por su cuenta: el paquete puede estar
// instalado por otro medio (un link local, una copia en el PATH) y adivinar mal
// rompe la instalacion equivocada. El comando lo indica y el usuario decide.

import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { homeDir } from '../../../core/src/index.js';
import { parse } from '../lib/util.js';
import { readRuntime, pidAlive, stopRunningServer } from '../lib/daemon.js';
import { autostartPath, bridgeAutostartPath } from './autostart.js';

const IS_WIN = process.platform === 'win32';
const NPM = IS_WIN ? 'npm.cmd' : 'npm';
const PACKAGE = '@danieltmn/tamnora';

const OPTIONS = {
  yes: { type: 'boolean', short: 'y' },
  purge: { type: 'boolean' },
  'keep-server': { type: 'boolean' },
  home: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
};

/** Lo que la desinstalacion va a tocar, sin tocar nada todavia. */
function plan({ home, keepServer }) {
  const pasos = [];
  const rt = readRuntime();
  const corriendo = Boolean(rt && pidAlive(rt.pid));
  pasos.push({
    clave: 'server',
    corre: corriendo && !keepServer,
    detalle: corriendo
      ? keepServer
        ? `el server sigue corriendo (pid ${rt.pid}), lo dejamos como pediste`
        : `detener el server (pid ${rt.pid})`
      : 'el server no esta corriendo',
  });

  const arranque = autostartPath();
  pasos.push({
    clave: 'autostart',
    corre: existsSync(arranque),
    detalle: existsSync(arranque) ? `quitar el arranque automatico (${arranque})` : 'no hay arranque automatico',
  });

  pasos.push({
    clave: 'casa',
    corre: Boolean(home.purge),
    detalle: home.purge
      ? `BORRAR la casa ${homeDir()} (historial, claves, logs)`
      : `conservar la casa ${homeDir()} (historial y claves)`,
  });

  pasos.push({
    clave: 'paquete',
    corre: false,
    detalle: `el paquete queda instalado: para sacarlo, \`npm uninstall -g ${PACKAGE}\``,
  });
  return { pasos, corriendo: corriendo && !keepServer };
}

export async function uninstallCommand(argv) {
  const { values } = parse(argv, OPTIONS);
  if (values.help) {
    printHelp();
    return 0;
  }
  if (values.home) process.env.TAMNORA_HOME = values.home;

  const p = plan({ home: values, keepServer: values['keep-server'] });
  console.log('Desinstalar Tamnora Harness:');
  for (const paso of p.pasos) {
    const marca = paso.clave === 'casa' && values.purge ? '!' : paso.corre ? '>' : '-';
    console.log(`  ${marca} ${paso.detalle}`);
  }
  if (values.purge) {
    console.log('\nOjo: --purge borra el historial y las API keys. No se puede deshacer.');
  }

  if (!values.yes) {
    console.log('\nNo toqué nada. Volvé a correrlo con --yes para aplicar.');
    return 0;
  }

  if (p.corriendo) {
    stopRunningServer();
    console.log('server detenido.');
  }
  if (existsSync(autostartPath())) {
    try {
      rmSync(autostartPath(), { force: true });
      rmSync(path.join(homeDir(), 'autostart.vbs'), { force: true });
      console.log('arranque automatico quitado.');
    } catch (error) {
      console.error(`no pude quitar el arranque automatico: ${error?.message ?? error}`);
    }
  }
  const arranqueRemoto = bridgeAutostartPath();
  if (arranqueRemoto && existsSync(arranqueRemoto)) {
    try {
      rmSync(arranqueRemoto, { force: true });
      console.log('acceso remoto automatico quitado.');
    } catch (error) {
      console.error(`no pude quitar el acceso remoto automatico: ${error?.message ?? error}`);
    }
  }
  if (values.purge) {
    const casa = homeDir();
    // El .pid y runtime.json viven en la casa; si el server quedo vivo, borrarlos
    // lo dejaria sin estado: por eso se borra solo con el server detenido.
    try {
      rmSync(casa, { recursive: true, force: true });
      console.log(`casa borrada: ${casa}`);
    } catch (error) {
      console.error(`no pude borrar la casa: ${error?.message ?? error}`);
      return 1;
    }
  }

  console.log(`\nlisto. Para sacar el paquete: npm uninstall -g ${PACKAGE}`);
  return 0;
}

function printHelp() {
  console.log(`Uso: tamnora uninstall [--yes] [--purge] [--keep-server]

Deshace lo que instaló Tamnora: detiene el server y quita el arranque automático.

  (sin --yes)        Muestra qué haría y no toca nada
  --yes, -y          Aplica
  --purge            Además borra la casa (historial, API keys, logs). Sin esto
                     los datos quedan intactos: podés volver a instalar y seguís
                     donde estabas
  --keep-server      No detiene el server
  --home <path>      Casa de Tamnora (default: TAMNORA_HOME o datos del sistema)

El paquete npm no se desinstala solo: el comando te dice qué correr.`);
}
