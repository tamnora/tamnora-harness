import { existsSync } from 'node:fs';
import net from 'node:net';
import {
  homeDir,
  homeExists,
  readApp,
  databasePath,
  serverLogPath,
  Store,
  readPackageVersion,
  compareVersions,
  fetchLatestVersion,
} from '../../../core/src/index.js';
import { parse } from '../lib/util.js';
import { pidAlive, readRuntime } from '../lib/daemon.js';

const OPTIONS = { home: { type: 'string' }, help: { type: 'boolean', short: 'h' } };

export async function doctorCommand(argv) {
  const { values } = parse(argv, OPTIONS);
  if (values.help) {
    console.log('Uso: tamnora doctor [--home <path>]\n\nVerifica Node, la casa, el puerto y la base.');
    return 0;
  }

  const [maj, min] = process.versions.node.split('.').map((n) => parseInt(n, 10));
  const nodeOk = maj > 22 || (maj === 22 && min >= 13);
  const checks = [
    [`Node ${process.versions.node}`, nodeOk, nodeOk ? '' : 'requiere Node >= 22.13 (node:sqlite)'],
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

  let ok = true;
  for (const [name, pass, hint] of checks) {
    console.log(`${pass ? '  OK  ' : ' FALTA'}  ${name}${hint ? `  ->  ${hint}` : ''}`);
    if (!pass && !name.startsWith('proveedor')) ok = false;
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
