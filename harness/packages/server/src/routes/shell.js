import { createTools } from '../lib/core.js';
import { readJson, sendJson, sendError } from '../lib/http.js';
import { requireLocal, resolveDirOr400 } from '../lib/workspace.js';

export function registerShell(route, ctx) {
  route('POST', '/api/shell', async ({ req, res }) => {
    if (!requireLocal(req, res, 'El shell solo está disponible en conexiones locales.')) {
      return;
    }
    const body = await readJson(req);
    const command = String(body.command ?? '').trim();
    if (!command) return sendError(res, 400, 'Falta "command".');
    const root = resolveDirOr400(res, body.cwd, ctx.cwd);
    if (!root) return;
    const tools = createTools({ root, enabled: ['bash'], yes: true });
    const output = await tools.execute('bash', { command });
    sendJson(res, 200, { command, cwd: root, output: String(output ?? '') });
  });
}
