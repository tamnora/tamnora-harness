import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { runCommand } from './commands/run.js';
import { replCommand } from './commands/repl.js';
import { evalCommand } from './commands/eval.js';
import { initCommand } from './commands/init.js';
import { mcpCommand } from './commands/mcp.js';
import { serveCommand } from './commands/serve.js';
import { serverCommand } from './commands/server.js';
import { userCommand } from './commands/user.js';
import { bridgeCommand } from './commands/bridge.js';
import { updateCommand } from './commands/update.js';
import { autostartCommand } from './commands/autostart.js';
import { doctorCommand } from './commands/doctor.js';
import { tuiCommand } from './commands/tui.js';
import { ensureUtf8Console } from './lib/util.js';
import { color } from './ui/color.js';

const COMMANDS = {
  run: runCommand,
  repl: replCommand,
  tui: tuiCommand,
  eval: evalCommand,
  init: initCommand,
  mcp: mcpCommand,
  serve: serveCommand,
  server: serverCommand,
  user: userCommand,
  bridge: bridgeCommand,
  update: updateCommand,
  autostart: autostartCommand,
  doctor: doctorCommand,
};

function readVersion() {
  try {
    const pkgPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../../package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    return pkg.version || '0.0.0';
  } catch {
    return '0.0.0';
  }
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

  // No subcommand → full-screen console on a TTY, else the line REPL
  if (process.stdin.isTTY && process.stdout.isTTY) return tuiCommand(argv);
  return replCommand(argv);
}

function printHelp() {
  console.log(`tamnora — harness local para IAs

Uso:
  tamnora                         Consola full-screen (REPL si no hay TTY)
  tamnora run "<prompt>"          Ejecutar una tarea headless
  tamnora eval <dataset.jsonl>    Correr un dataset de evaluación
  tamnora mcp                     Listar servidores y herramientas MCP
  tamnora server [--init|--start|--reload|--stop|--status|--logs]   Server en segundo plano
  tamnora user                    Usuario local (login del server)
  tamnora bridge [--start|--reload|--stop|--status]   Tunel publico (tunnelmole) + QR
  tamnora autostart install|remove    Arranque automatico del server
  tamnora serve                   Consola web local (primer plano)
  tamnora doctor                  Verificar Node, casa, puerto y base
  tamnora update                  Buscar/instalar una version nueva
  tamnora init                    Crear tamnora.json

También: tamnora repl · tamnora tui
Corré "tamnora <comando> --help" para ver las opciones de cada comando.`);
}
