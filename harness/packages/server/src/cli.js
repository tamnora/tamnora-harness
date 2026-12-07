import path from 'node:path';
import { parseArgs } from 'node:util';
import { ensureUtf8Console } from './lib/core.js';
import { createTamnoraServer } from './server.js';

const OPTIONS = {
  port: { type: 'string' },
  host: { type: 'string' },
  dir: { type: 'string' },
  static: { type: 'string' },
  yes: { type: 'boolean', short: 'y' },
  help: { type: 'boolean', short: 'h' },
};

/** Entry point shared by `tamnora serve` and the standalone server bin. */
export async function serveCommand(argv) {
  ensureUtf8Console();
  const { values } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: false });
  if (values.help) {
    printHelp();
    return 0;
  }

  const cwd = values.dir ? path.resolve(values.dir) : process.cwd();
  const instance = await createTamnoraServer({
    cwd,
    port: values.port ? Number(values.port) : undefined,
    host: values.host,
    staticDir: values.static ? path.resolve(values.static) : undefined,
    yes: Boolean(values.yes),
  });

  const info = await instance.listen();
  process.stdout.write(`tamnora server → ${info.url}\n`);
  process.stdout.write(`  workspace ${cwd}\n`);
  process.stdout.write(`  ${instance.config.provider}/${instance.config.model || '(sin modelo)'}\n`);
  process.stdout.write('  Ctrl+C para salir\n');

  return new Promise((resolve) => {
    let stopping = false;
    const shutdown = async () => {
      if (stopping) return;
      stopping = true;
      await instance.close();
      resolve(0);
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  });
}

function printHelp() {
  console.log(`Uso: tamnora serve [opciones]

Levanta la consola del harness (chat) en localhost.

Opciones:
  --port <n>       Puerto (default: el de tamnora.json en server.port, o 4517)
  --host <addr>    Interfaz (default: la de tamnora.json en server.host, o 127.0.0.1)
  --dir <path>     Directorio del proyecto
  --static <dir>   Servir un build estático propio en "/"
  -y, --yes        Auto-aprobar tools con permiso "ask"`);
}
