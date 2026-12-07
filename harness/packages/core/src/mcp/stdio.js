// MCP (Model Context Protocol) client over the stdio transport (Node only).
//
// Spawns the server as a child process and speaks newline-delimited JSON-RPC
// 2.0 over its stdin/stdout.

import { spawn } from 'node:child_process';
import {
  PROTOCOL_VERSION,
  CLIENT_INFO,
  mcpResultToText,
  mcpResourceToText,
  mcpPromptToText,
} from './common.js';
import { resolveEnvMap } from '../config/secrets.js';

/**
 * On Windows, bare commands like `npx`/`uvx` are `.cmd` shims that require a
 * shell. Absolute paths (node.exe, ...) must NOT use a shell or spaces break.
 */
function shouldUseShell(server, command) {
  if (typeof server.shell === 'boolean') return server.shell;
  if (process.platform !== 'win32') return false;
  if (/[\\/]/.test(command)) return false;
  // Ejecutables reales: sin shell (evita el warning DEP0190 de Node).
  if (/^(node|nodejs|deno|bun|python3?|php)$/i.test(command)) return false;
  return true;
}

// Con `shell: true` Node concatena los args sin escapar: un arg con
// metacaracteres (`&`, `|`, `<`, `>`, `^`, `%`, `!`) inyectaria comandos. Misma
// regla que `lib/procs.js` del server.
const SAFE_SHELL_ARG = /^[^&|<>^%!"\r\n]+$/;

function assertSafeShellArgs(server, command, args = []) {
  if (!shouldUseShell(server, command)) return;
  for (const arg of args) {
    if (!SAFE_SHELL_ARG.test(String(arg))) {
      throw new Error(`MCP stdio: argumento no permitido con shell en Windows: "${arg}".`);
    }
  }
}

// Variables minimas para que un proceso hijo comun (node, npx, uvx) arranque.
const BASE_ENV_KEYS = [
  'PATH',
  'PATHEXT',
  'SystemRoot',
  'windir',
  'ComSpec',
  'TEMP',
  'TMP',
  'TMPDIR',
  'USERPROFILE',
  'HOME',
  'APPDATA',
  'LOCALAPPDATA',
  'LANG',
  'LC_ALL',
  'TZ',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
];

/**
 * Construye el entorno del hijo MCP. Por defecto **no** hereda `process.env`
 * (asi un MCP de terceros no puede leer tokens del shell); solo pasa un
 * baseline seguro mas el `env` declarado. `inheritEnv: true` restaura la
 * herencia completa para servidores de confianza.
 */
export function childEnv(server = {}) {
  const declared = resolveEnvMap(server.env ?? {});
  if (server.inheritEnv === true) return { ...process.env, ...declared };

  const base = {};
  for (const key of BASE_ENV_KEYS) {
    if (process.env[key] !== undefined) base[key] = process.env[key];
  }
  return { ...base, ...declared };
}

/**
 * Launch an MCP stdio server, initialize it and list its tools.
 *
 * @param {{id:string, name?:string, command:string, args?:string[], env?:object, inheritEnv?:boolean, cwd?:string, shell?:boolean}} server
 * @param {{signal?:AbortSignal, timeout?:number}} [opts]
 */
export async function connectMcpStdioServer(server, { signal, timeout = 30000 } = {}) {
  const command = server.command;
  if (!command) throw new Error(`MCP stdio: falta "command" en el servidor ${server.id ?? ''}`);
  const args = server.args ?? [];
  assertSafeShellArgs(server, command, args);

  // Con `shell: true` Node concatena los args sin escapar y avisa (DEP0190): se
  // arma un unico comando string, con los args ya validados por
  // `assertSafeShellArgs`. Mismo patron que `lib/procs.js` y `commands/update.js`.
  const shell = shouldUseShell(server, command);
  const [cmd, cmdArgs] = shell ? [[command, ...args].join(' '), []] : [command, args];

  const child = spawn(cmd, cmdArgs, {
    cwd: server.cwd,
    env: childEnv(server),
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    shell,
  });

  let buffer = '';
  let closed = false;
  let toolsStale = false;
  let rpcId = 0;
  const pending = new Map();
  const stderrChunks = [];

  const stderrTail = () => {
    const text = stderrChunks.join('').trim();
    return text ? `: ${text.split('\n').slice(-3).join(' ')}` : '';
  };

  const failAll = (error) => {
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer);
      reject(error);
    }
    pending.clear();
  };

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      if (message.id === undefined) {
        if (message.method === 'notifications/tools/list_changed') toolsStale = true;
        continue;
      }
      const entry = pending.get(message.id);
      if (!entry) continue;
      pending.delete(message.id);
      clearTimeout(entry.timer);
      if (message.error) entry.reject(new Error(message.error.message ?? 'MCP error'));
      else entry.resolve(message.result);
    }
  });

  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderrChunks.push(chunk);
    if (stderrChunks.length > 50) stderrChunks.shift();
  });
  child.on('exit', (code) => {
    closed = true;
    failAll(new Error(`MCP stdio: el proceso de ${server.id ?? command} terminó (code ${code})${stderrTail()}`));
  });
  child.on('error', (error) => {
    closed = true;
    failAll(error);
  });

  function send(message) {
    if (closed) throw new Error('MCP stdio: proceso cerrado');
    child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  function request(method, params) {
    const id = ++rpcId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`MCP stdio: timeout en "${method}" (${timeout}ms)`));
      }, timeout);
      timer.unref?.();
      pending.set(id, { resolve, reject, timer });
      try {
        send({ jsonrpc: '2.0', id, method, params });
      } catch (error) {
        clearTimeout(timer);
        pending.delete(id);
        reject(error);
      }
    });
  }

  function notify(method, params) {
    send({ jsonrpc: '2.0', method, params });
  }

  function close() {
    if (closed) return;
    closed = true;
    signal?.removeEventListener('abort', close);
    failAll(new Error('MCP stdio: sesión cerrada'));
    try {
      child.stdin.end();
    } catch {
      // already closed
    }
    if (!child.killed) child.kill();
  }

  signal?.addEventListener('abort', close, { once: true });

  try {
    const init = await request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: CLIENT_INFO,
    });
    notify('notifications/initialized', {});
    const capabilities = init?.capabilities ?? {};
    const tools = (await request('tools/list', {}))?.tools ?? [];

    let resources = [];
    if (capabilities.resources) {
      try {
        resources = (await request('resources/list', {}))?.resources ?? [];
      } catch {
        resources = [];
      }
    }
    let prompts = [];
    if (capabilities.prompts) {
      try {
        prompts = (await request('prompts/list', {}))?.prompts ?? [];
      } catch {
        prompts = [];
      }
    }

    return {
      server,
      transport: 'stdio',
      capabilities,
      tools,
      resources,
      prompts,
      stderr: () => stderrChunks.join(''),
      alive: () => !closed,
      async callTool(name, args) {
        const result = await request('tools/call', { name, arguments: args ?? {} });
        return mcpResultToText(result);
      },
      async refreshTools() {
        if (!toolsStale) return tools;
        toolsStale = false;
        const fresh = (await request('tools/list', {}))?.tools;
        if (Array.isArray(fresh)) {
          tools.length = 0;
          tools.push(...fresh);
        }
        return tools;
      },
      async listResources() {
        return (await request('resources/list', {}))?.resources ?? resources;
      },
      async readResource(uri) {
        return mcpResourceToText(await request('resources/read', { uri }));
      },
      async listPrompts() {
        return (await request('prompts/list', {}))?.prompts ?? prompts;
      },
      async getPrompt(name, args) {
        return mcpPromptToText(await request('prompts/get', { name, arguments: args ?? {} }));
      },
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
