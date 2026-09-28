/**
 * Aggregate evaluation results into per-model and per-scorer summaries.
 * @param {object[]} results
 */
export function summarize(results) {
  const byModel = new Map();
  const byScorer = new Map();
  let passed = 0;
  let errors = 0;
  let durationMs = 0;

  for (const result of results) {
    passed += result.passed ? 1 : 0;
    errors += result.error ? 1 : 0;
    durationMs += result.durationMs ?? 0;

    const model = byModel.get(result.model) ?? {
      model: result.model,
      total: 0,
      passed: 0,
      errors: 0,
      durationMs: 0,
    };
    model.total += 1;
    model.passed += result.passed ? 1 : 0;
    model.errors += result.error ? 1 : 0;
    model.durationMs += result.durationMs ?? 0;
    byModel.set(result.model, model);

    for (const detail of result.trace?.scorers ?? []) {
      const scorer = byScorer.get(detail.scorer) ?? { scorer: detail.scorer, total: 0, passed: 0 };
      scorer.total += 1;
      scorer.passed += detail.passed ? 1 : 0;
      byScorer.set(detail.scorer, scorer);
    }
  }

  const models = [...byModel.values()].map((m) => ({
    ...m,
    passRate: m.total ? m.passed / m.total : 0,
  }));
  const scorers = [...byScorer.values()].map((s) => ({
    ...s,
    passRate: s.total ? s.passed / s.total : 0,
  }));

  return { total: results.length, passed, errors, durationMs, models, scorers };
}
