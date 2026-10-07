import path from 'node:path';
import { gitStatus, gitDiff } from '../lib/core.js';
import { sendJson, sendError } from '../lib/http.js';
import { isInside, localOk, requireLocal, resolveDirOr400 } from '../lib/workspace.js';

export function registerGit(route, ctx) {
  const resolveRoot = (req, res, raw) => {
    if (!ctx.authEnabled && !requireLocal(req, res, 'El estado de git solo está disponible en conexiones locales.')) {
      return null;
    }
    // Con auth (sesion ya validada) se permite por el tunel, pero el cwd
    // pedido queda confinado al workspace salvo conexion local de verdad.
    const root = resolveDirOr400(res, localOk(req) ? raw : null, ctx.cwd);
    return root;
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
