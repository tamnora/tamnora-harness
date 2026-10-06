import path from 'node:path';
import { gitStatus, gitDiff } from '../lib/core.js';
import { sendJson, sendError } from '../lib/http.js';
import { isLoopback, resolveExistingDir } from '../lib/workspace.js';

function isInside(root, target) {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function registerGit(route, ctx) {
  const resolveRoot = (req, res, raw) => {
    if (!isLoopback(req.socket.localAddress)) {
      sendError(res, 403, 'El estado de git solo está disponible en conexiones locales.');
      return null;
    }
    try {
      return resolveExistingDir(raw || ctx.cwd);
    } catch (error) {
      sendError(res, 400, error.message);
      return null;
    }
  };

  route('GET', '/api/git/status', async ({ req, res, query }) => {
    const root = resolveRoot(req, res, query.get('cwd'));
    if (!root) return;
    const status = await gitStatus(root);
    sendJson(res, 200, { root, ...status });
  });

  route('GET', '/api/git/diff', async ({ req, res, query }) => {
    const root = resolveRoot(req, res, query.get('cwd'));
    if (!root) return;
    const rel = String(query.get('path') ?? '').replace(/^[/\\]+/, '');
    if (rel && !isInside(root, path.resolve(root, rel))) {
      return sendError(res, 400, 'La ruta queda fuera del workspace.');
    }
    const result = await gitDiff(root, { path: rel, staged: query.get('staged') === '1' });
    if (!result.ok) return sendError(res, 400, result.error ?? 'No se pudo obtener el diff.');
    sendJson(res, 200, { root, path: rel || null, ...result });
  });
}
