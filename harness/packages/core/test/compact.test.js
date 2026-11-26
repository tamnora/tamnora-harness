import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveHistory, planCompaction } from '../src/agent/compact.js';

test('liveHistory saca al asesor y la marca de compactación, y recorta hasta el cursor', () => {
  const history = [
    { id: 'a', role: 'user', content: '1' },
    { id: 'b', role: 'assistant', name: 'advisor', content: 'charla' },
    { id: 'c', role: 'assistant', content: '2' },
    { id: 'd', role: 'user', content: '3' },
    { id: 'e', role: 'assistant', name: 'advisor', mode: 'summary', content: 'resumen de lo hecho' },
    { id: 'f', role: 'assistant', name: 'compact', mode: 'compact', content: 'resumen de contexto' },
    { id: 'g', role: 'assistant', name: 'objective', mode: 'objective', content: '{"goal":"g","met":true}' },
  ];
  // El consejo, el resumen del asesor, la marca de compactación y la tarjeta del
  // objetivo nunca entran al contexto del modelo.
  assert.deepEqual(liveHistory(history).map((m) => m.id), ['a', 'c', 'd']);
  assert.deepEqual(liveHistory(history, 'a').map((m) => m.id), ['c', 'd']);
  // Cursor inexistente: no perdemos contexto, devolvemos todo (sin asesor).
  assert.deepEqual(liveHistory(history, 'zzz').map((m) => m.id), ['a', 'c', 'd']);
});

test('planCompaction decide por umbral, tamano y contexto', () => {
  const mk = (n, size = 4000) => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, role: 'user', content: 'x'.repeat(size) }));
  // Sin contexto conocido no compacta.
  assert.equal(planCompaction(mk(20), { contextTokens: 0 }), null);
  // Debajo del umbral no compacta.
  assert.equal(planCompaction(mk(3), { contextTokens: 100000, threshold: 0.75, keepLast: 2 }), null);
  // Muy pocos mensajes: no compacta aunque el contexto sea chico.
  assert.equal(planCompaction(mk(4), { contextTokens: 100, threshold: 0.75, keepLast: 4 }), null);

  const live = mk(12);
  const plan = planCompaction(live, { contextTokens: 1000, threshold: 0.75, keepLast: 8 });
  assert.ok(plan);
  assert.equal(plan.toSummarize.length, 4);
  assert.equal(plan.keep.length, 8);
  assert.equal(plan.cursor, 'm3');
});
