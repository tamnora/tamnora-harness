import { writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  homeDir,
  ensureHome,
  homeExists,
  readApp,
  writeApp,
  ensureApp,
  databasePath,
  pidPath,
  serverLogPath,
  openBrowser,
} from '../../../core/src/index.js';
import { createTamnoraServer } from '../../../server/src/index.js';
import { parse, num } from '../lib/util.js';
import {
  applyHomeOverride,
  killPid,
  pidAlive,
  readRuntime,
  writeRuntime,
  clearRuntime,
  stopRunningServer,
  portHint,
  createFileLogger,
  spawnDetached,
  waitForState,
  tailLines,
} from '../lib/daemon.js';

const OPTIONS = {
  init: { type: 'boolean' },
  start: { type: 'boolean' },
  stop: { type: 'boolean' },
  reload: { type: 'boolean' },
  status: { type: 'boolean' },
  logs: { type: 'boolean' },
  follow: { type: 'boolean', short: 'f' },
  stream: { type: 'boolean' },
  foreground: { type: 'boolean' },
  'no-tunnel': { type: 'boolean' },
  port: { type: 'string' },
  host: { type: 'string' },
  dir: { type: 'string' },
  home: { type: 'string' },
  force: { type: 'boolean' },
  open: { type: 'boolean' },
  yes: { type: 'boolean', short: 'y' },
  help: { type: 'boolean', short: 'h' },
};

function applyHome(values) {
  applyHomeOverride(values);
}

const log = createFileLogger(serverLogPath());

export async function serverCommand(argv) {
  const { values } = parse(argv, OPTIONS);
  if (values.help) {
    printHelp();
    return 0;
  }
  applyHome(values);

  if (values.init) return cmdInit(values);
  if (values.stop) return cmdStop();
  if (values.status) return cmdStatus();
  if (values.logs) return cmdLogs(values);
  if (values.reload) return cmdReload(values);
  return cmdStart(values);
}

async function cmdInit(values) {
  ensureHome();
  const existed = homeExists();
  if (existed && !values.force) {
    console.log(`Ya existe configuracion en ${homeDir()}`);
    console.log('Usa --force para reconfigurar (se pisa app.json).');
  } else {
    if (existed && stopRunningServer()) {
      console.log('Habia un server corriendo; lo detuve para reconfigurar.');
    }
    const app = readApp();
    if (values.port) app.port = num(values.port, app.port);
    if (values.host) app.host = values.host;
    if (values['no-tunnel']) app.tunnel = { ...app.tunnel, provider: 'none' };
    writeApp(app);
    ensureApp();
    console.log(`Casa Tamnora creada en ${homeDir()}`);
  }
  return cmdStart(values);
}

async function cmdStart(values) {
  ensureHome();
  const app = ensureApp();
  const port = num(values.port, app.port || 4517);
  const host = values.host || app.host || '127.0.0.1';
  if (app.port !== port || app.host !== host) {
    app.port = port;
    app.host = host;
    writeApp(app);
  }
  const cwd = values.dir ? path.resolve(values.dir) : process.cwd();

  const isChild = Boolean(process.env.TAMNORA_DETACHED);
  const foreground = Boolean(values.stream || values.foreground) || isChild;

if (!isChild) {
    const cur = readRuntime();
    if (cur && pidAlive(cur.pid)) {
      console.log(`Tamnora ya esta corriendo (pid ${cur.pid}).`);
      printStatus(cur);
      // Solo con --open: abrir el navegador es una decision explicita.
      if (values.open) await openBrowser(cur.url, { log: (line) => console.warn(line) });
      return 0;
    }
  }

if (!foreground) {
    const bin = process.argv[1];
    const args = [bin, 'server', '--stream', '--port', String(port), '--host', host];
    if (values.dir) args.push('--dir', cwd);
    if (process.env.TAMNORA_HOME) args.push('--home', process.env.TAMNORA_HOME);
    if (values.yes) args.push('--yes');
    // El hijo es quien.listen() y por lo tanto quien abriria el navegador: el
    // flag tiene que viajar con el o `--open` no serviria de nada.
    if (values.open) args.push('--open');
    const { child, isDead } = spawnDetached(args, { envFlag: 'TAMNORA_DETACHED' });
    console.log(`Tamnora arrancando en segundo plano (pid ${child.pid})...`);
    const rt = await waitForState(() => readRuntime(), { childPid: child.pid, isDead, timeoutMs: 30000, tickMs: 400 });
    const tail = rt ? '' : tailLines(serverLogPath(), 8);
    if (tail) {
      console.log('');
      console.log(`Ultimas lineas de ${serverLogPath()}:`);
      console.log(tail);
    }
    const current = rt || readRuntime();
    if (current) printStatus(current);
    else console.log('No pude confirmar el arranque. Revisa: tamnora server --logs');
    return current ? 0 : 1;
  }

  return runForeground({ values, port, host, cwd });
}

async function runForeground({ values, port, host, cwd }) {
  let instance;
  try {
    instance = await createTamnoraServer({ cwd, port, host, dbPath: databasePath(), yes: Boolean(values.yes) });
  } catch (err) {
    log(`ERROR: ${err.message}`);
    return 1;
  }

  let info;
  try {
    info = await instance.listen({ port, host });
  } catch (err) {
    if (err && err.code === 'EADDRINUSE') {
      log(`ERROR: puerto ${port} ocupado (¿ya corre Tamnora?). Usa --port <otro> o \`tamnora server --stop\`.`);
      const hint = portHint(port);
      if (hint) log(`  lo esta usando: ${hint}`);
      return 1;
    }
    log(`ERROR: ${err.message}`);
    return 1;
  }

  const runtime = {
    pid: process.pid,
    port: info.port,
    host: info.host,
    url: info.url,
    cwd,
    provider: instance.config.provider,
    model: instance.config.model || '',
    tunnel: 'none',
    startedAt: new Date().toISOString(),
    children: [],
  };
  writeRuntime(runtime);
  try {
    writeFileSync(pidPath(), String(process.pid));
  } catch {
    /* nada */
  }
log(`Tamnora escuchando en ${info.url} (workspace ${cwd})`);
if (!instance.ctx.authEnabled) {
    log('aviso: sin usuario configurado; el server no pide login. Crea uno: tamnora user --name <n> --password <p>');
  }
  // Abrir la consola es opt-in (`--open`). Solo cuando queda escuchando: si hubo
  // EADDRINUSE ya hay una consola abierta sirviendo.
  if (values.open) await openBrowser(info.url, { log: (line) => log(line) });

  return new Promise((resolve) => {
    let closing = false;
    const shutdown = async () => {
      if (closing) return;
      closing = true;
      log('Cerrando Tamnora...');
      try {
        await instance.close();
      } catch {
        /* nada */
      }
      clearRuntime();
      resolve(0);
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  });
}

async function cmdStop() {
  const rt = readRuntime();
  const pid = rt && rt.pid ? rt.pid : readPid();
  const stopped = [];
  if (pid && pidAlive(pid)) {
    killPid(pid);
    if (rt && Array.isArray(rt.children)) {
      for (const c of rt.children) killPid(c);
    }
    stopped.push(`server ${pid}`);
  }
  clearRuntime();
  if (!stopped.length) {
    console.log('Tamnora no esta corriendo.');
    return 0;
  }
  console.log(`Tamnora detenido (${stopped.join(', ')}).`);
  return 0;
}

async function cmdReload(values) {
  const previous = readRuntime();
  await cmdStop();
  for (let i = 0; i < 25 && previous?.pid && pidAlive(previous.pid); i++) {
    await new Promise((r) => setTimeout(r, 200));
  }
  return cmdStart(values);
}

async function cmdStatus() {
  const rt = readRuntime();
  if (!rt || !pidAlive(rt.pid)) {
    console.log('Tamnora detenido.');
    return 0;
  }
  printStatus(rt);
  return 0;
}

async function cmdLogs(values) {
  const file = serverLogPath();
  const initial = tailLines(file, 40);
  console.log(initial || `(sin logs en ${file})`);
  if (!values.follow) return 0;
  let offset = initial.length;
  return new Promise((resolve) => {
    const timer = setInterval(() => {
      let text = '';
      try {
        text = readFileSync(file, 'utf8');
      } catch {
        return;
      }
      if (text.length > offset) {
        process.stdout.write(text.slice(offset));
        offset = text.length;
      }
    }, 1000);
    const stop = () => {
      clearInterval(timer);
      resolve(0);
    };
    process.once('SIGINT', stop);
  });
}

function printStatus(rt) {
  console.log(`Tamnora corriendo (pid ${rt.pid})`);
  console.log(`  url      : ${rt.url}`);
  console.log(`  workspace: ${rt.cwd}`);
  console.log(`  modelo   : ${rt.provider}${rt.model ? `/${rt.model}` : ''}`);
  console.log(`  casa     : ${homeDir()}`);
  console.log(`  logs     : ${serverLogPath()}`);
}

function readPid() {
  try {
    return parseInt(readFileSync(pidPath(), 'utf8'), 10);
  } catch {
    return 0;
  }
}

function printHelp() {
  console.log(`Uso: tamnora server [accion] [opciones]

Arranca la consola del harness como servicio local (segundo plano por defecto).

Acciones:
  --init            Crea/valida la casa y arranca
  --start           Arranca en segundo plano (default)
  --reload          Reinicia (aplica config/codigo)
  --stop            Detiene
  --status          Estado del server
  --logs [-f]       Ultimas lineas del log (--follow / -f lo sigue)
  --stream          Corre en primer plano (debug); --foreground es equivalente

Opciones:
  --port <n>        Puerto (default: el de app.json, 4517)
  --host <addr>     Interfaz (default: 127.0.0.1)
  --dir <path>      Workspace del server
  --home <path>     Casa de Tamnora (default: TAMNORA_HOME o datos del sistema)
  --force           Con --init: reconfigura pisando app.json
  --no-tunnel       Con --init: deja el acceso remoto desactivado (provider none)
  --open            Abrir la consola en el navegador al arrancar (default: no abrir)
  -y, --yes         Auto-aprobar tools con permiso "ask"`);
}
