import { runCommand } from './commands/run.js';
import { replCommand } from './commands/repl.js';
import { initCommand } from './commands/init.js';
import { mcpCommand } from './commands/mcp.js';
import { serveCommand } from './commands/serve.js';
import { serverCommand } from './commands/server.js';
import { userCommand } from './commands/user.js';
import { bridgeCommand } from './commands/bridge.js';
import { updateCommand } from './commands/update.js';
import { autostartCommand } from './commands/autostart.js';
import { doctorCommand } from './commands/doctor.js';
import { configCommand } from './commands/config.js';
import { dbCommand } from './commands/db.js';
import { uninstallCommand } from './commands/uninstall.js';
import { ensureUtf8Console } from './lib/util.js';
import { readPackageVersion } from './lib/core.js';
import { color } from './ui/color.js';

const COMMANDS = {
  run: runCommand,
  repl: replCommand,
  init: initCommand,
  mcp: mcpCommand,
  serve: serveCommand,
  server: serverCommand,
  user: userCommand,
  bridge: bridgeCommand,
  update: updateCommand,
  autostart: autostartCommand,
  doctor: doctorCommand,
  config: configCommand,
  db: dbCommand,
  uninstall: uninstallCommand,
};

function readVersion() {
  return readPackageVersion();
}

export async function runCli(argv) {
  ensureUtf8Console();
  const [command, ...rest] = argv;

  if (command === '-h' || command === '--help' || command === 'help') {
    printHelp();
    return 0;
  }
  if (command === '-v' || command === '--version') {
    console.log(`tamnora ${readVersion()}`);
    return 0;
  }

  const handler = command && COMMANDS[command];
  if (handler) return handler(rest);

  if (command && !command.startsWith('-')) {
    console.error(color.red(`Comando desconocido: ${command}`));
    printHelp();
    return 1;
  }

  // No subcommand → REPL de linea
  return replCommand(argv);
}

function printHelp() {
  console.log(`tamnora — harness local para IAs

Uso:
  tamnora                         REPL de linea en la terminal
  tamnora run "<prompt>"          Ejecutar una tarea headless
  tamnora mcp                     Listar servidores y herramientas MCP
  tamnora server [--init|--start|--reload|--stop|--status|--logs]   Server en segundo plano (--web abre el navegador)
  tamnora user                    Usuario local (login del server)
  tamnora bridge [--start|--reload|--stop|--status]   Acceso remoto con Tailscale + QR
  tamnora autostart install|remove    Arranque automatico del server
  tamnora serve                   Consola web local (primer plano)
  tamnora doctor                  Verificar Node, casa, puerto y base
  tamnora config export|import    Exportar/importar la configuracion (proveedores + ajustes)
  tamnora update                  Buscar/instalar una version nueva
  tamnora init                    Crear tamnora.json

También: tamnora repl
Corré "tamnora <comando> --help" para ver las opciones de cada comando.`);
}
