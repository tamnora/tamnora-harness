// Ajustes del asesor (app.json -> advisor) y una prueba manual que corre una
// consulta real para ver que devuelve el modelo.

import { resolveAdvisor, consultAdvisor } from '../lib/advisor.js';
import { readApp, writeApp } from '../lib/core.js';
import { readJson, sendJson, sendError } from '../lib/http.js';

export function registerAdvisor(route, ctx) {
  route('GET', '/api/advisor/settings', ({ res }) => {
    sendJson(res, 200, resolveAdvisor(ctx.app));
  });

  route('PUT', '/api/advisor/settings', async ({ req, res }) => {
    const body = await readJson(req);
    const app = readApp();
    const current = resolveAdvisor(ctx.app);
    const next = { ...current };
    if ('enabled' in body) next.enabled = body.enabled === true;
    if ('code' in body) next.code = body.code !== false;
    if ('explain' in body) next.explain = body.explain !== false;
    if ('advice' in body) next.advice = body.advice !== false;
    if ('summary' in body) next.summary = body.summary === true;
    if ('notes' in body) next.notes = String(body.notes ?? '').slice(0, 2000);
    if ('provider' in body) next.provider = String(body.provider ?? '').trim().slice(0, 60);
    if ('model' in body) next.model = String(body.model ?? '').trim().slice(0, 120);
    if ('maxWords' in body) {
      const value = Number(body.maxWords);
      next.maxWords = Number.isFinite(value)
        ? Math.min(Math.max(Math.round(value), 10), 120)
        : current.maxWords;
    }
    app.advisor = next;
    writeApp(app);
    ctx.app = app;
    sendJson(res, 200, resolveAdvisor(app));
  });

  route('POST', '/api/advisor/test', async ({ res }) => {
    const options = resolveAdvisor(ctx.app);
    const providerId = options.provider || ctx.effectiveProviderId();
    const model = options.model || ctx.effectiveModel();
    if (!model) return sendError(res, 400, 'Elegí un proveedor y un modelo primero.');
    const { provider, config } = ctx.resolveProvider({
      ...ctx.providerSettings(providerId),
      apiKey: ctx.apiKeyFor(providerId),
    });
    // Turno de ejemplo con una edicion: alcanza para ver si el asesor aporta algo.
    const messages = [
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            id: 'test-1',
            type: 'function',
            function: { name: 'edit', arguments: JSON.stringify({ path: 'src/auth.js' }) },
          },
        ],
      },
      {
        role: 'tool',
        tool_call_id: 'test-1',
        name: 'edit',
        content: 'Editado src/auth.js\n- const token = "secreto123"\n+ const token = process.env.TOKEN',
      },
    ];
    const advice = await consultAdvisor({
      provider,
      config,
      model,
      userInput: 'Revisá el manejo del token de sesión.',
      answer: 'Listo, ajusté el archivo.',
      messages,
      options,
    });
    if (!advice) return sendError(res, 502, 'El asesor no devolvió una respuesta interpretable.');
    sendJson(res, 200, advice);
  });
}
