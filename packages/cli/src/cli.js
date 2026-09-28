import { runCommand } from './commands/run.js';
import { replCommand } from './commands/repl.js';
import { evalCommand } from './commands/eval.js';
import { initCommand } from './commands/init.js';
import { mcpCommand } from './commands/mcp.js';
import { serveCommand } from './commands/serve.js';
import { tuiCommand } from './commands/tui.js';
import { color } from './ui/color.js';

const COMMANDS = {
  run: runCommand,
  repl: replCommand,
  tui: tuiCommand,
  eval: evalCommand,
  init: initCommand,
  mcp: mcpCommand,
  serve: serveCommand,
};

export async function runCli(argv) {
  const [command, ...rest] = argv;

  if (command === '-h' || command === '--help' || command === 'help') {
    printHelp();
    return 0;
  }
  if (command === '-v' || command === '--version') {
    console.log('tamnora 0.0.0');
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
  tamnora serve                   Consola web local (chat + evaluación)
  tamnora init                    Crear tamnora.json

También: tamnora repl · tamnora tui
Corré "tamnora <comando> --help" para ver las opciones de cada comando.`);
}
