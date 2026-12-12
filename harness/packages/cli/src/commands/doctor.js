import { existsSync } from 'node:fs';
import net from 'node:net';
import {
  homeDir,
  homeExists,
  readApp,
  loadConfig,
  inspectInstructions,
  databasePath,
  serverLogPath,
  Store,
  readPackageVersion,
  compareVersions,
  fetchLatestVersion,
  sintetizar,
} from '../../../core/src/index.js';
import { parse } from '../lib/util.js';
import { pidAlive, readRuntime } from '../lib/daemon.js';

const OPTIONS = {
  home: { type: 'string' },
  voz: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

/** Minimo soportado (declarado en `package.json` → engines.node). */
const MIN_NODE = [22, 13];

/** Compara `[mayor, menor, parche]` contra el minimo. */
function atLeastVersion(current = [], min = []) {
  for (let i = 0; i < min.length; i += 1) {
    const a = Number(current[i] ?? 0);
    const b = Number(min[i] ?? 0);
    if (a !== b) return a > b;
  }
  return true;
}

export async function doctorCommand(argv) {
  const { values } = parse(argv, OPTIONS);
  if (values.help) {
    console.log('Uso: tamnora doctor [--home <path>] [--voz]\n\nVerifica Node, la casa, el puerto y la base. Con --voz prueba tambien el servicio de voz.');
    return 0;
  }

  const nodeVersion = process.versions.node.split('.').map((n) => parseInt(n, 10));
  const nodeOk = atLeastVersion(nodeVersion, MIN_NODE);
  const checks = [
    [`Node ${process.versions.node}`, nodeOk, nodeOk ? '' : `requiere Node >= ${MIN_NODE.join('.')} (node:sqlite)`],
  ];

  const cfgOk = homeExists();
  checks.push([`casa (${homeDir()})`, cfgOk, cfgOk ? '' : 'corre: tamnora server --init']);

  const app = readApp();
  const rt = readRuntime();
  const serverLive = Boolean(rt && pidAlive(rt.pid));
  const port = serverLive && rt.port ? rt.port : app.port || 4517;
  const host = serverLive && rt.host ? rt.host : app.host || '127.0.0.1';
  const portFree = await isPortFree(port, host);
  checks.push([`puerto ${port}`, portFree || serverLive, portFree ? '' : 'ocupado (¿ya corre Tamnora?)']);

  const db = databasePath();
  const dbOk = existsSync(db);
  let provider = '';
  if (dbOk) {
    try {
      const store = new Store(db);
      provider = store.getSetting('activeProvider') || '';
      store.close();
    } catch {
      /* base ilegible */
    }
  }
  checks.push(['base de datos', dbOk, dbOk ? '' : 'se creara al primer uso']);
  checks.push(['proveedor activo', Boolean(provider), provider || 'elegi uno en la consola (npm: tamnora serve)']);

  let instructions = null;
  try {
    const config = await loadConfig(process.cwd());
    instructions = await inspectInstructions(process.cwd(), config.instructions, { warn: config.instructionsWarn });
  } catch {
    instructions = null;
  }
  if (instructions?.files.length) {
    const names = instructions.files.map((file) => file.path).join(', ');
    const kb = Math.round(instructions.bytes / 1024);
    const hint = `${kb} KB · ~${instructions.tokens} tokens${instructions.percent ? ` · ${instructions.percent}% de la ventana` : ''}`;
    checks.push([
      `instrucciones (${names})`,
      instructions.level === 'ok' ? true : undefined,
      instructions.level === 'ok' ? hint : `${hint} -> partí el archivo o mové detalle a docs/`,
    ]);
  }

  const current = readPackageVersion();
  let versionHint = '';
  try {
    const latest = await fetchLatestVersion();
    versionHint =
      compareVersions(latest, current) > 0 ? `hay v${latest}: corre tamnora update --yes` : 'al dia';
  } catch (error) {
    versionHint = `no pude verificar (${error?.message ?? error})`;
  }
  checks.push([`version (v${current})`, true, versionHint]);

  if (serverLive) checks.push([`server (pid ${rt.pid})`, true, rt.url || '']);
  checks.push([`logs`, true, serverLogPath()]);

  // El servicio de voz es un servicio externo sin contrato: se prueba solo si se
  // pide, porque toca la red y tarda un par de segundos.
  if (values.voz) checks.push(await checkVoz());

  let ok = true;
  for (const [name, pass, hint] of checks) {
    const label = pass === undefined ? ' AVISO' : pass ? '  OK  ' : ' FALTA';
    console.log(`${label}  ${name}${hint ? `  ->  ${hint}` : ''}`);
    if (pass === false && !name.startsWith('proveedor')) ok = false;
  }
  return ok ? 0 : 1;
}

function isPortFree(port, host) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => server.close(() => resolve(true)));
    server.listen(port, host);
  });
}

/**
 * Prueba el servicio de voz sintetizando una frase. Si la voz configurada no
 * responde, se prueba la voz por defecto: asi se distingue "el servicio esta
 * caido" de "esta voz ya no existe".
 *
 * Entre intentos hay que esperar: el servicio se queja (fallo de handshake) si
 * se le abren varias conexiones seguidas, y sin la pausa un fallo transitorio
 * hace parecer que la voz no existe.
 */
async function checkVoz() {
  const voz = readApp()?.tts?.voice || '';
  const etiqueta = voz ? `voz (${voz})` : 'voz';
  const esperar = () => new Promise((resolve) => setTimeout(resolve, 3000));
  try {
    const mp3 = await sintetizar('prueba de voz', voz ? { voice: voz } : {});
    return [etiqueta, true, `${mp3.length} bytes`];
  } catch (error) {
    const detalle = error?.message ?? error;
    if (!voz) return [etiqueta, false, `el servicio no responde: ${detalle}`];
    await esperar();
    try {
      await sintetizar('prueba de voz');
      return [etiqueta, false, `esa voz no responde (${detalle}); la voz por defecto si: cambia la voz en Ajustes`];
    } catch {
      return [etiqueta, false, `el servicio no responde: ${detalle}`];
    }
  }
}
