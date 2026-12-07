import {
  setHome,
  readApp,
  writeApp,
  ensureApp,
  makeUser,
  userValidName,
  randomToken,
} from '../../../core/src/index.js';
import { parse } from '../lib/util.js';
import { stopRunningServer } from '../lib/daemon.js';

const OPTIONS = {
  name: { type: 'string' },
  password: { type: 'string' },
  home: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
};

export async function userCommand(argv) {
  const { values, positionals } = parse(argv, OPTIONS);
  if (values.help) {
    printHelp();
    return 0;
  }
  if (values.home) setHome(values.home);

  ensureApp();
  const app = readApp();
  const sub = (positionals[0] || (values.name || values.password ? 'set' : 'show')).toLowerCase();

  if (sub === 'show' || sub === 'list') {
    if (!app.user) {
      console.log('Sin usuario configurado (el server no pide login).');
      return 0;
    }
    console.log(`usuario: ${app.user.name}`);
    console.log(`creado : ${app.user.created}`);
    return 0;
  }

  if (sub === 'remove' || sub === 'del' || sub === 'rm') {
    if (!app.user) {
      console.log('No hay usuario configurado.');
      return 0;
    }
    app.user = null;
    persist(app, 'Usuario eliminado (el server deja de pedir login).');
    return 0;
  }

  if (sub === 'set' || sub === 'add' || sub === 'passwd' || sub === 'password') {
    const name = String(values.name || app.user?.name || '').trim();
    if (!userValidName(name)) {
      console.error('Nombre invalido (letras, numeros, . _ -; 1-32). Usa --name <nombre>.');
      return 1;
    }
    let password = values.password || '';
    let generated = false;
    if (!password && process.stdin.isTTY) {
      password = await askHidden(`Contrasena para "${name}" (enter = generar): `);
    }
    if (!password) {
      password = randomToken(12);
      generated = true;
    }
    const prev = app.user && app.user.name === name ? app.user : null;
    app.user = makeUser(name, password, prev);
    persist(app, `Usuario "${name}" configurado.`);
    if (generated) console.log(`  contrasena: ${password}  (generada)`);
    return 0;
  }

  printHelp();
  return 1;
}

function persist(app, message) {
  if (stopRunningServer()) console.log('Habia un server corriendo; lo detuve para aplicar el cambio.');
  writeApp(app);
  console.log(message);
  console.log('  volve a arrancar: tamnora server --start');
}

function askHidden(question) {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    process.stdout.write(question);
    const wasRaw = stdin.isRaw;
    if (stdin.isTTY) stdin.setRawMode(true);
    stdin.resume();
    let value = '';
    const cleanup = () => {
      stdin.off('data', onData);
      if (stdin.isTTY) stdin.setRawMode(Boolean(wasRaw));
      stdin.pause();
    };
    const onData = (chunk) => {
      for (const ch of chunk.toString('utf8')) {
        if (ch === '\r' || ch === '\n') {
          cleanup();
          process.stdout.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u0003') {
          cleanup();
          process.stdout.write('\n');
          process.exit(130);
        }
        if (ch === '\u007f' || ch === '\b') {
          value = value.slice(0, -1);
          continue;
        }
        if (ch >= ' ') value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

function printHelp() {
  console.log(`Uso: tamnora user [show|set|passwd|remove] [--name <n>] [--password <p>]

Administra el usuario local (v1: uno solo). Al cambiar el usuario se detiene el
server; volve a arrancarlo con \`tamnora server --start\`.

  (sin args)         Muestra el usuario actual
  set | passwd       Crea/cambia el usuario (--name, --password)
  remove             Elimina el usuario (el server deja de pedir login)

Opciones:
  --name <n>         Nombre del usuario (letras, numeros, . _ -; 1-32)
  --password <p>     Contrasena (sin esto se pide interactiva o se genera)
  --home <path>      Casa de Tamnora (default: TAMNORA_HOME o datos del sistema)`);
}
