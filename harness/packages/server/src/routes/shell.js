import { createTools } from '../lib/core.js';
import { readJson, sendJson, sendError } from '../lib/http.js';
import { isLoopback, resolveExistingDir } from '../lib/workspace.js';

export function registerShell(route, ctx) {
  route('POST', '/api/shell', async ({ req, res }) => {
    if (!isLoopback(req.socket.localAddress)) {
      return sendError(res, 403, 'El shell solo está disponible en conexiones locales.');
    }
    const body = await readJson(req);
    const command = String(body.command ?? '').trim();
    if (!command) return sendError(res, 400, 'Falta "command".');
    let root;
    try {
      root = resolveExistingDir(body.cwd || ctx.cwd);
    } catch (error) {
      return sendError(res, 400, error.message);
    }
    const tools = createTools({ root, enabled: ['bash'], yes: true });
    const output = await tools.execute('bash', { command });
    sendJson(res, 200, { command, cwd: root, output: String(output ?? '') });
  });
}
