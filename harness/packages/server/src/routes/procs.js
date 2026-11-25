import {
  detectProcCandidates,
  killPort,
  loadProjectProcs,
  portInfo,
  probeLocalPort,
  procState,
  saveProjectProcs,
} from '../lib/core.js';
import { readJson, sendJson, sendError } from '../lib/http.js';
import { requireLocal, resolveDirOr400 } from '../lib/workspace.js';

export function registerProcs(route, ctx) {
  const probe = (port) => (ctx.probePort ?? probeLocalPort)(port);

  route('GET', '/api/procs', async ({ res }) => {
    const list = ctx.procs.list();
    // El estado (y por lo tanto el color de la tarjeta) se calcula aca: un
    // proceso puede estar vivo y todavia no escuchar el puerto.
    const states = await Promise.all(
      list.map(async (proc) => {
        const listening = proc.running && proc.port ? (await probe(proc.port)).listening : false;
        return procState({ running: proc.running, status: proc.status, port: proc.port, listening });
      })
    );
    sendJson(res, 200, {
      enabled: ctx.procsEnabled,
      allow: ctx.procs.allowed,
      procs: list.map((proc, index) => ({ ...proc, state: states[index] })),
    });
  });

  route('GET', '/api/procs/detect', ({ res, query }) => {
    if (!ctx.procsEnabled) return sendJson(res, 200, { cwd: ctx.cwd, chips: [] });
    const dir = resolveDirOr400(res, query.get('cwd'), ctx.cwd);
    if (!dir) return;
    const chips = loadProjectProcs(dir).map((chip) => ({ ...chip, allowed: ctx.procs.allows(chip.command) }));
    sendJson(res, 200, { cwd: dir, chips });
  });

  // Config declarada del proyecto + sugerencias detectadas: es lo que alimenta
  // el formulario de `/procs-init` (nadie tiene que editar el JSON a mano).
  route('GET', '/api/procs/config', ({ res, query }) => {
    const dir = resolveDirOr400(res, query.get('cwd'), ctx.cwd);
    if (!dir) return;
    const processes = loadProjectProcs(dir).map((chip) => ({
      label: chip.label,
      dir: path_relative(dir, chip.cwd),
      command: chip.command,
      args: chip.args,
      ...(chip.port ? { port: chip.port } : {}),
    }));
    let suggestions = [];
    try {
      suggestions = detectProcCandidates(dir);
    } catch {
      suggestions = [];
    }
    sendJson(res, 200, { cwd: dir, exists: processes.length > 0, processes, suggestions });
  });

  route('PUT', '/api/procs/config', async ({ req, res }) => {
    if (!requireLocal(req, res, 'Editar los procesos solo está disponible en conexiones locales.')) return;
    const body = await readJson(req);
    const dir = resolveDirOr400(res, body.cwd, ctx.cwd);
    if (!dir) return;
    try {
      const processes = saveProjectProcs(dir, body.processes);
      sendJson(res, 200, { cwd: dir, processes });
    } catch (error) {
      sendError(res, 400, error.message);
    }
  });

  route('POST', '/api/procs/start', async ({ req, res }) => {
    if (!requireLocal(req, res, 'Iniciar procesos solo está disponible en conexiones locales.')) return;
    if (!ctx.procsEnabled) return sendError(res, 403, 'Los procesos están deshabilitados (processes.enabled = false).');
    const body = await readJson(req);
    const dir = resolveDirOr400(res, body.cwd, ctx.cwd);
    if (!dir) return;
    // Si el puerto ya esta tomado por algo de afuera, el dev server moriria con un
    // "Port already in use" que no dice quien lo tiene.
    const port = Number(body.port) || 0;
    if (port) {
      // Primero lo nuestro: si el puerto lo ocupa un proceso del panel, el mensaje
      // util es "detenelo", no "liberá el puerto".
      const mine = ctx.procs.list().find((proc) => proc.running && proc.port === port);
      if (mine) {
        return sendError(
          res,
          409,
          `Ya hay un proceso corriendo en el puerto ${port} (${mine.command} ${mine.args.join(' ')}). Detenelo primero.`
        );
      }
      const busy = await probe(port);
      if (busy.listening) {
        return sendError(res, 409, `El puerto ${port} ya está en uso. Liberalo (/portkill ${port}) o cambiá el puerto.`);
      }
    }
    try {
      const proc = ctx.procs.start({ cwd: dir, command: body.command, args: body.args, port: body.port });
      sendJson(res, 201, { proc });
    } catch (error) {
      sendError(res, 400, error.message);
    }
  });

  route('DELETE', '/api/procs/:id', ({ req, res, params }) => {
    if (!requireLocal(req, res, 'Quitar procesos solo está disponible en conexiones locales.')) return;
    try {
      if (!ctx.procs.remove(params.id)) return sendError(res, 404, 'Proceso no encontrado.');
      sendJson(res, 200, { ok: true });
    } catch (error) {
      sendError(res, 400, error.message);
    }
  });

  route('GET', '/api/procs/:id/logs', ({ res, params, query }) => {
    const data = ctx.procs.logs(params.id, Number(query.get('since')) || 0);
    if (!data) return sendError(res, 404, 'Proceso no encontrado.');
    sendJson(res, 200, data);
  });

  route('POST', '/api/procs/:id/stop', async ({ req, res, params }) => {
    if (!requireLocal(req, res, 'Detener procesos solo está disponible en conexiones locales.')) return;
    // Detener libera tambien el puerto declarado: un dev server con watcher lanza
    // el hijo real desacoplado y matar el arbol no lo alcanza.
    const result = await ctx.procs.stop(params.id);
    if (!result.ok) return sendError(res, 404, 'Proceso no encontrado.');
    sendJson(res, 200, { ok: true, port: result.port, freed: result.freed });
  });

  async function killPortHandler({ req, res }) {
    if (!requireLocal(req, res, 'Matar procesos solo está disponible en conexiones locales.')) {
      return;
    }
    const body = await readJson(req);
    try {
      sendJson(res, 200, await killPort(body.port));
    } catch (error) {
      sendError(res, 400, error.message);
    }
  }

  route('POST', '/api/ports/kill', killPortHandler);

  route('GET', '/api/ports/:port', async ({ req, res, params }) => {
    if (!requireLocal(req, res, 'Consultar puertos solo está disponible en conexiones locales.')) {
      return;
    }
    try {
      sendJson(res, 200, await portInfo(params.port));
    } catch (error) {
      sendError(res, 400, error.message);
    }
  });
}

/** `dir` relativo a la raiz, con `/` como separador. */
function path_relative(root, target) {
  const rel = String(target ?? '')
    .slice(String(root ?? '').length)
    .replace(/^[/\\]+/, '')
    .split('\\')
    .join('/');
  return rel || '.';
}
