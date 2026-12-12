// `POST /api/static-server`: sirve una carpeta del proyecto con Node, Python o
// PHP, eligiendo el puerto (8000 → 8080) y registrando el proceso en procs.

import path from 'node:path';
import { probeLocalPort } from '../lib/core.js';
import { readJson, sendError, sendJson } from '../lib/http.js';
import { RUNTIME_LABELS, resolveStaticPort, staticServerSpec } from '../lib/staticServer.js';
import { isInside, requireLocal, resolveDirOr400, resolveExistingDir } from '../lib/workspace.js';

export function registerStaticServer(route, ctx) {
  const probe = (port) => (ctx.probePort ?? probeLocalPort)(port);

  route('POST', '/api/static-server', async ({ req, res }) => {
    if (!requireLocal(req, res, 'El servidor estático solo está disponible en conexiones locales.')) return;
    if (!ctx.procsEnabled) {
      return sendError(res, 403, 'Los procesos están deshabilitados (processes.enabled = false).');
    }
    const body = await readJson(req);
    const root = resolveDirOr400(res, body.root, ctx.cwd);
    if (!root) return;

    const rel = String(body.path ?? '')
      .replace(/^[/\\]+/, '')
      .trim();
    if (rel.includes('\0')) return sendError(res, 400, 'Ruta inválida.');
    const target = rel ? path.resolve(root, rel) : root;
    if (!isInside(root, target)) return sendError(res, 400, 'La carpeta queda fuera del proyecto.');
    let dir;
    try {
      dir = resolveExistingDir(target);
    } catch (error) {
      return sendError(res, 400, error.message);
    }

    const runtime = String(body.runtime ?? 'node').toLowerCase();
    try {
      staticServerSpec(runtime, dir, 1);
    } catch (error) {
      return sendError(res, 400, error.message);
    }

    const requested =
      body.port === undefined || body.port === null || body.port === '' ? 0 : Number(body.port);
    if (requested && (!Number.isInteger(requested) || requested < 1 || requested > 65535)) {
      return sendError(res, 400, 'El puerto tiene que ser un número entre 1 y 65535.');
    }
    let port;
    try {
      port = await resolveStaticPort({ requested, probe });
    } catch (error) {
      return sendError(res, error.status ?? 400, error.message);
    }

    const mine = ctx.procs.list().find((proc) => proc.running && proc.port === port);
    if (mine) {
      return sendError(res, 409, `Ya hay un proceso corriendo en el puerto ${port}. Detenelo primero.`);
    }
    const busy = await probe(port);
    if (busy.listening) {
      return sendError(res, 409, `El puerto ${port} está en uso. Elegí otro o liberalo con /portkill ${port}.`);
    }

    try {
      const spec = staticServerSpec(runtime, dir, port);
      const proc = ctx.procs.start({ cwd: spec.cwd, command: spec.command, args: spec.args, port });
      sendJson(res, 201, {
        url: `http://127.0.0.1:${port}/`,
        port,
        runtime,
        label: RUNTIME_LABELS[runtime] ?? runtime,
        folder: rel ? rel.split(/[\\/]+/).join('/') : '.',
        proc,
      });
    } catch (error) {
      sendError(res, 400, error.message);
    }
  });
}
