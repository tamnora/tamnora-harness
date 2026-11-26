import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  DEFAULT_MAX_ATTEMPTS,
  normalizeCriterion,
  normalizeObjective,
  evaluateCriterion,
  allPassed,
  failingResults,
  buildObjectivePrompt,
  buildReport,
} from '../src/agent/objective.js';
import { runObjective } from '../src/agent/runObjective.js';
import { runCriterion } from '../src/tools/criteria.js';

const noSleep = async () => {};
const noBackoff = { attemptBackoffMs: [0], verifyBackoffMs: [] };

const objectiveWith = (criteria, extra = {}) => ({ goal: 'dejar los tests en verde', criteria, ...extra });

test('normalizeObjective exige goal y al menos un criterio valido', () => {
  assert.equal(normalizeObjective(null), null);
  assert.equal(normalizeObjective({ criteria: [{ run: 'pnpm test' }] }), null);
  assert.equal(normalizeObjective({ goal: 'algo' }), null);
  assert.equal(normalizeObjective({ goal: 'algo', criteria: [{}] }), null);
  assert.equal(normalizeObjective({ goal: '  ', criteria: [{ run: 'x' }] }), null);
  const ok = normalizeObjective(objectiveWith([{ run: 'pnpm test' }]));
  assert.equal(ok.goal, 'dejar los tests en verde');
  assert.equal(ok.criteria.length, 1);
  assert.equal(ok.maxAttempts, DEFAULT_MAX_ATTEMPTS);
});

test('normalizeObjective da ids estables y unicos y acota maxAttempts', () => {
  const objective = normalizeObjective(
    objectiveWith([{ id: 'Tests!', run: 'a' }, { id: 'tests-', run: 'b' }, { run: 'c' }], { maxAttempts: 99 }),
  );
  assert.deepEqual(objective.criteria.map((c) => c.id), ['tests', 'tests-2', 'c3']);
  assert.equal(objective.maxAttempts, 10);
  assert.equal(normalizeObjective(objectiveWith([{ run: 'a' }], { maxAttempts: 0 })).maxAttempts, DEFAULT_MAX_ATTEMPTS);
});

test('normalizeCriterion descarta lo ambiguo y lo que no es http(s)', () => {
  assert.equal(normalizeCriterion({ run: 'a', url: 'http://x' }), null);
  assert.equal(normalizeCriterion({ url: 'ftp://x' }), null);
  assert.equal(normalizeCriterion({ run: '  ' }), null);
  const remote = normalizeCriterion({ url: 'http://127.0.0.1:4517/api/health' });
  assert.equal(remote.kind, 'url');
  assert.deepEqual(remote.expect, { status: 200 });
  const local = normalizeCriterion({ run: 'pnpm test' });
  assert.equal(local.kind, 'run');
  assert.deepEqual(local.expect, { exitCode: 0 });
  assert.equal(local.timeoutMs, 120_000);
});

test('evaluateCriterion evalua exitCode, status y stdout (AND)', () => {
  const run = normalizeCriterion({ run: 'pnpm test' });
  assert.equal(evaluateCriterion(run, { exitCode: 0 }).ok, true);
  const failed = evaluateCriterion(run, { exitCode: 1 });
  assert.equal(failed.ok, false);
  assert.match(failed.detail, /exit 1 \(esperaba 0\)/);

  const url = normalizeCriterion({ url: 'http://127.0.0.1:4517/api/health' });
  assert.equal(evaluateCriterion(url, { status: 200 }).ok, true);
  assert.equal(evaluateCriterion(url, { status: 500 }).ok, false);

  const both = normalizeCriterion({ run: 'curl x', expect: { exitCode: 0, stdout: 'ok' } });
  assert.equal(evaluateCriterion(both, { exitCode: 0, stdout: 'todo ok' }).ok, true);
  const half = evaluateCriterion(both, { exitCode: 0, stdout: 'nada' });
  assert.equal(half.ok, false);
  assert.match(half.detail, /no contiene «ok»/);
});

test('evaluateCriterion reporta el error de ejecucion', () => {
  const criterion = normalizeCriterion({ run: 'pnpm test' });
  const result = evaluateCriterion(criterion, { error: 'timeout tras 2 s' });
  assert.equal(result.ok, false);
  assert.match(result.detail, /timeout tras 2 s/);
  assert.equal(evaluateCriterion(null, {}).ok, false);
});

test('allPassed y failingResults', () => {
  assert.equal(allPassed([]), false);
  assert.equal(allPassed([{ ok: true }, { ok: true }]), true);
  assert.equal(allPassed([{ ok: true }, { ok: false }]), false);
  assert.equal(failingResults([{ id: 'a', ok: true }, { id: 'b', ok: false }]).length, 1);
});

test('buildReport dice cuantos criterios pasan y cuales fallan', () => {
  const objective = normalizeObjective(objectiveWith([{ run: 'pnpm test' }, { url: 'http://127.0.0.1:1/x' }]));
  const results = [
    evaluateCriterion(objective.criteria[0], { exitCode: 0 }),
    evaluateCriterion(objective.criteria[1], { status: 500 }),
  ];
  const report = buildReport(objective, results, { attempt: 1, attempts: 2 });
  assert.match(report, /Verificacion: 1\/2 criterios · intento 1\/2/);
  assert.match(report, /\[ok\] pnpm test — exit 0/);
  assert.match(report, /\[falla\].*status 500/);
  assert.match(report, /objetivo NO cumplido \(1 de 2 criterios fallan\)/);
  assert.match(buildReport(objective, results.map((r) => ({ ...r, ok: true }))), /objetivo cumplido/);
});

test('buildObjectivePrompt lista el objetivo y como se mide', () => {
  const objective = normalizeObjective(objectiveWith([{ run: 'pnpm test' }, { url: 'http://127.0.0.1:4517/api/health' }]));
  const prompt = buildObjectivePrompt(objective);
  assert.match(prompt, /## Objetivo: dejar los tests en verde/);
  assert.match(prompt, /`pnpm test` → \{"exitCode":0\}/);
  assert.match(prompt, /GET http:\/\/127\.0\.0\.1:4517\/api\/health/);
  assert.equal(buildObjectivePrompt(null), '');
});

test('runObjective termina cuando el objetivo se cumple', async () => {
  const objective = objectiveWith([{ run: 'pnpm test' }]);
  const attempts = [];
  const result = await runObjective({
    objective,
    runAttempt: async ({ attempt, report }) => {
      attempts.push({ attempt, report });
      return { content: `intento ${attempt}` };
    },
    verify: async () => [{ exitCode: 0 }],
    sleep: noSleep,
    ...noBackoff,
  });
  assert.equal(result.stopReason, 'objective_met');
  assert.equal(result.attempts, 1);
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].report, '');
  assert.equal(result.lastRun.content, 'intento 1');
  assert.match(result.report, /objetivo cumplido/);
});

test('runObjective reintenta con el informe del intento anterior', async () => {
  const objective = objectiveWith([{ run: 'pnpm test' }], { maxAttempts: 3 });
  const reports = [];
  let call = 0;
  const result = await runObjective({
    objective,
    runAttempt: async ({ report }) => {
      reports.push(report);
      call += 1;
      return { content: 'ok' };
    },
    verify: async () => [{ exitCode: call < 3 ? 1 : 0 }],
    sleep: noSleep,
    ...noBackoff,
  });
  assert.equal(result.stopReason, 'objective_met');
  assert.equal(result.attempts, 3);
  assert.equal(reports[0], '');
  assert.match(reports[1], /objetivo NO cumplido/);
  assert.match(reports[2], /intento 2\/3/);
});

test('runObjective se rinde al agotar los intentos y deja el informe', async () => {
  const objective = objectiveWith([{ run: 'pnpm test' }], { maxAttempts: 2 });
  const events = [];
  const result = await runObjective({
    objective,
    runAttempt: async () => ({ content: 'intenté' }),
    verify: async () => [{ exitCode: 1 }],
    onEvent: (event) => events.push(event),
    sleep: noSleep,
    ...noBackoff,
  });
  assert.equal(result.stopReason, 'gave_up');
  assert.equal(result.attempts, 2);
  assert.match(result.report, /objetivo NO cumplido/);
  assert.deepEqual(
    events.map((e) => e.type),
    ['objective', 'verify', 'objective', 'objective', 'verify', 'objective'],
  );
});

test('runObjective no re-verifica el criterio que ya paso', async () => {
  const objective = objectiveWith([{ id: 'a', run: 'a' }, { id: 'b', run: 'b' }], { maxAttempts: 3 });
  const verified = [];
  let call = 0;
  const result = await runObjective({
    objective,
    runAttempt: async () => ({}),
    verify: async ({ criteria }) => {
      verified.push(...criteria.map((c) => c.id));
      call += 1;
      if (criteria[0].id === 'a') return [{ exitCode: 0 }];
      return [{ exitCode: call > 2 ? 0 : 1 }];
    },
    sleep: noSleep,
    ...noBackoff,
  });
  assert.equal(result.stopReason, 'objective_met');
  assert.deepEqual(verified, ['a', 'b', 'b']);
});

test('runObjective reintenta un criterio que falla y despues pasa', async () => {
  const objective = objectiveWith([{ run: 'pnpm test' }]);
  let calls = 0;
  const result = await runObjective({
    objective,
    runAttempt: async () => ({}),
    verify: async () => {
      calls += 1;
      return [{ exitCode: calls === 1 ? 1 : 0 }];
    },
    verifyBackoffMs: [0, 0],
    attemptBackoffMs: [0],
    sleep: noSleep,
  });
  assert.equal(result.stopReason, 'objective_met');
  assert.equal(calls, 2);
  assert.equal(result.attempts, 1);
});

test('runObjective corta si abortan', async () => {
  const objective = objectiveWith([{ run: 'pnpm test' }]);
  const controller = new AbortController();
  controller.abort();
  const result = await runObjective({
    objective,
    runAttempt: async () => ({}),
    verify: async () => [{ exitCode: 0 }],
    signal: controller.signal,
    sleep: noSleep,
    ...noBackoff,
  });
  assert.equal(result.stopReason, 'aborted');
  assert.equal(result.attempts, 0);
});

test('runObjective rechaza un objetivo sin criterios o sin funciones', async () => {
  await assert.rejects(() => runObjective({ objective: { goal: 'x' }, verify: async () => [] }), /runAttempt/);
  await assert.rejects(() => runObjective({ objective: { goal: 'x' }, runAttempt: async () => {} }), /verify/);
  await assert.rejects(
    () => runObjective({ objective: { goal: 'x' }, runAttempt: async () => {}, verify: async () => [] }),
    /objetivo invalido/,
  );
});

test('un criterio de error no rompe el run: falla con el detalle', async () => {
  const objective = objectiveWith([{ run: 'pnpm test' }]);
  const result = await runObjective({
    objective,
    runAttempt: async () => ({}),
    verify: async () => {
      throw new Error('el comando exploto');
    },
    sleep: noSleep,
    ...noBackoff,
  });
  assert.equal(result.stopReason, 'gave_up');
  assert.match(result.report, /el comando exploto/);
});

test('runCriterion ejecuta un comando en el workspace y devuelve su exit', async () => {
  const ok = normalizeCriterion({ run: 'node -e "process.exit(0)"' });
  const okResult = await runCriterion(ok);
  assert.equal(okResult.exitCode, 0);
  assert.equal(evaluateCriterion(ok, okResult).ok, true);

  const bad = normalizeCriterion({ run: 'node -e "process.exit(3)"' });
  const badResult = await runCriterion(bad);
  assert.equal(badResult.exitCode, 3);
  assert.equal(evaluateCriterion(bad, badResult).ok, false);
});

test('runCriterion encuentra el texto en stdout', async () => {
  const criterion = normalizeCriterion({ run: 'node -e "console.log(\'listo\')"', expect: { stdout: 'listo' } });
  const result = await runCriterion(criterion);
  assert.match(result.stdout, /listo/);
  assert.equal(evaluateCriterion(criterion, result).ok, true);
});

test('runCriterion corta por timeout', async () => {
  const criterion = normalizeCriterion({ run: 'node -e "setTimeout(() => {}, 5000)"', timeoutMs: 1000 });
  const result = await runCriterion(criterion);
  assert.match(result.error, /timeout tras 1 s/);
  assert.equal(evaluateCriterion(criterion, result).ok, false);
});

test('runCriterion verifica una url local (el loopback es el caso normal)', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/api/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    } else {
      res.writeHead(500);
      res.end('no');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const healthy = normalizeCriterion({ url: `http://127.0.0.1:${port}/api/health` });
    const healthyResult = await runCriterion(healthy);
    assert.equal(healthyResult.status, 200);
    assert.equal(evaluateCriterion(healthy, healthyResult).ok, true);

    const body = normalizeCriterion({ url: `http://127.0.0.1:${port}/api/health`, expect: { stdout: '"ok":true' } });
    assert.equal(evaluateCriterion(body, healthyResult).ok, true);

    const broken = normalizeCriterion({ url: `http://127.0.0.1:${port}/roto` });
    const brokenResult = await runCriterion(broken);
    assert.equal(brokenResult.status, 500);
    assert.equal(evaluateCriterion(broken, brokenResult).ok, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('runCriterion contra un puerto cerrado devuelve error, no excepcion', async () => {
  const criterion = normalizeCriterion({ url: 'http://127.0.0.1:1/nada', timeoutMs: 2000 });
  const result = await runCriterion(criterion);
  assert.ok(result.error);
  assert.equal(evaluateCriterion(criterion, result).ok, false);
});
