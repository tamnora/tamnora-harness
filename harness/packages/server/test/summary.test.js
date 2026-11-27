import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

test('el resumen cuenta sesiones, turnos, tokens y proyectos reales', async () => {
  const { instance, base } = await startServer();
  try {
    const store = instance.store;
    const a = store.createSession({ title: 'A', cwd: '/proj/a' });
    const b = store.createSession({ title: 'B', cwd: '/proj/b' });
    store.addMessage(a, { role: 'user', content: 'hola', tokens_in: 100, tokens_out: 0 });
    store.addMessage(a, { role: 'assistant', content: 'hola', tokens_in: 0, tokens_out: 50 });
    store.addMessage(a, { role: 'tool', content: 'resultado' });
    store.addMessage(b, { role: 'user', content: 'chau', tokens_in: 20, tokens_out: 5 });

    const data = await (await fetch(`${base}/api/summary`)).json();
    assert.equal(data.sessions.total, 2);
    assert.equal(data.sessions.projects, 2);
    // Un turno es un mensaje del usuario: ni las rondas del asistente ni las tools cuentan.
    assert.equal(data.turns.total, 2);
    assert.equal(data.turns.today, 2);
    assert.equal(data.turns.days.length, 14);
    assert.equal(data.turns.days.at(-1).turns, 2);
    assert.equal(data.tokens.in, 120);
    assert.equal(data.tokens.out, 55);
    // La serie de tokens cubre la misma ventana que la de turnos.
    assert.equal(data.tokens.days.length, 14);
    assert.equal(data.tokens.days.at(-1).in, 120);
    assert.equal(data.tokens.days.at(-1).out, 55);
    assert.equal(data.projects.length, 2);
    assert.deepEqual(
      data.projects.map((project) => project.turns).sort(),
      [1, 1]
    );
    assert.ok(data.tools.total > 0);
    assert.equal(typeof data.tools.ask, 'number');
    assert.equal(typeof data.providers.enabled, 'number');
    assert.ok(data.now > 0);
  } finally {
    await instance.close();
  }
});

test('el resumen trae tools mas usadas, sesiones recientes y el delta de ayer', async () => {
  const { instance, base } = await startServer();
  try {
    const store = instance.store;
    const id = store.createSession({ title: 'Con tools', cwd: '/proj/tools', model: 'm-1' });
    store.addMessage(id, { role: 'user', content: 'hola' });
    store.addMessage(id, { role: 'tool', name: 'bash', content: 'ok' });
    store.addMessage(id, { role: 'tool', name: 'bash', content: 'ok' });
    store.addMessage(id, { role: 'tool', name: 'read', content: 'ok' });
    store.addMessage(id, { role: 'assistant', content: 'listo', tokens_in: 70, tokens_out: 10 });

    const data = await (await fetch(`${base}/api/summary`)).json();
    assert.deepEqual(data.topTools.slice(0, 2), [
      { name: 'bash', count: 2 },
      { name: 'read', count: 1 },
    ]);
    const recent = data.recentSessions[0];
    assert.equal(recent.id, id);
    assert.equal(recent.title, 'Con tools');
    assert.equal(recent.model, 'm-1');
    assert.equal(recent.running, false);
    assert.equal(recent.awaiting, 0);
    assert.equal(recent.tokens.in, 70);
    assert.equal(recent.tokens.out, 10);
    // El dia de ayer existe como punto de comparacion, aunque este en cero.
    assert.equal(data.turns.yesterday, 0);
    assert.equal(data.turns.today, 1);
  } finally {
    await instance.close();
  }
});

test('el resumen respeta la ventana de dias y las tools del modo activo', async () => {
  const { instance, base } = await startServer();
  try {
    const store = instance.store;
    store.setSetting('activeMode', 'plan');
    const id = store.createSession({ title: 'C', cwd: '/proj/c' });
    store.addMessage(id, { role: 'user', content: 'hola' });

    const week = await (await fetch(`${base}/api/summary?days=7`)).json();
    assert.equal(week.turns.days.length, 7);
    assert.equal(week.tools.mode, 'plan');

    store.setSetting('activeMode', 'agent');
    const full = await (await fetch(`${base}/api/summary`)).json();
    assert.equal(full.tools.mode, 'agent');
    // Plan es de solo lectura: nunca expone mas tools que el modo agente.
    assert.ok(week.tools.total <= full.tools.total);
  } finally {
    await instance.close();
  }
});
