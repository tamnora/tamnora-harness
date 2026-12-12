// `GET /api/instructions`: mide las instrucciones del proyecto (AGENTS.md y
// `config.instructions`) y devuelve el desglose por seccion para `/evaluar-agents`.
// Solo lectura: el corte se decide y se aplica aparte, con permiso de escritura.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { auditInstructions, inspectInstructions, instructionWarning, loadRules } from '../lib/core.js';
import { sendJson } from '../lib/http.js';
import { resolveDirOr400 } from '../lib/workspace.js';

function positive(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** Resumen de las reglas por path ya declaradas (solo nombre y globs). */
async function rulesSummary(root, patterns) {
  if (!patterns?.length) return [];
  const rules = await loadRules(root, patterns).catch(() => []);
  return rules.map((rule) => ({ id: rule.id, name: rule.name, paths: rule.paths }));
}

export function registerInstructions(route, ctx) {
  route('GET', '/api/instructions', async ({ res, query }) => {
    const root = resolveDirOr400(res, query.get('cwd'), ctx.cwd);
    if (!root) return;

    const files = ctx.config.instructions ?? ['AGENTS.md'];
    // `context` es la ventana del modelo activo (la manda la consola): con eso
    // el reporte dice que porcentaje de la ventana se comen las instrucciones.
    const contextTokens = positive(query.get('context'));
    const report = await inspectInstructions(root, files, {
      warn: ctx.config.instructionsWarn,
      contextTokens,
    });

    const audited = [];
    for (const entry of report.files) {
      const text = await readFile(path.join(root, entry.path), 'utf8').catch(() => '');
      audited.push({ ...auditInstructions(text, { file: entry.path }), ...entry });
    }

    sendJson(res, 200, {
      cwd: root,
      files: audited,
      bytes: report.bytes,
      chars: report.chars,
      tokens: report.tokens,
      level: report.level,
      percent: report.percent,
      contextTokens: report.contextTokens,
      limits: report.limits,
      missing: report.missing,
      warning: instructionWarning(report),
      rules: await rulesSummary(root, ctx.config.rules ?? []),
    });
  });
}
