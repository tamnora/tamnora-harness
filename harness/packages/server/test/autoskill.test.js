import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAutoskillArgs, summarizeOutput } from '../src/lib/autoskill.js';

test('autoskill arranca en seco salvo que se pida instalar', () => {
  // El default es mirar: no escribe nada en el proyecto.
  assert.deepEqual(buildAutoskillArgs({ dryRun: true }), ['-y', 'autoskills', '--dry-run']);
  assert.deepEqual(buildAutoskillArgs({}), ['-y', 'autoskills', '--dry-run']);
  // Instalar de verdad solo con yes.
  assert.deepEqual(buildAutoskillArgs({ yes: true, dryRun: false }), ['-y', 'autoskills', '--yes']);
  // `yes` gana sobre `dryRun`.
  assert.deepEqual(buildAutoskillArgs({ yes: true, dryRun: true }), ['-y', 'autoskills', '--yes']);
});

test('summarizeOutput recorta sin perder el principio', () => {
  assert.equal(summarizeOutput(''), '(autoskills no devolvió salida)');
  assert.equal(summarizeOutput('   '), '(autoskills no devolvió salida)');
  assert.equal(summarizeOutput('corto'), 'corto');
  const largo = 'x'.repeat(3000);
  const recortado = summarizeOutput(largo, 100);
  assert.ok(recortado.length < largo.length);
  assert.match(recortado, /salida recortada/);
  assert.ok(recortado.startsWith('x'.repeat(100)));
});
