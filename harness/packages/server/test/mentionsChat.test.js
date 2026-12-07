import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';
// La mencion `@subagente` en el chat: un id que existe se acepta y uno que no se
// rechaza con 400 (antes el mensaje entraba igual y lo tomaba el agente principal,
// en silencio).
test('una mencion a un subagente inexistente se rechaza con 400', async () => {
  const { instance, base } = await startServer();
  const json = { 'Content-Type': 'application/json' };
  try {
    let res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ input: '@luke revisá el PR', model: 'm' }),
    });
    assert.equal(res.status, 400);
    const data = await res.json();
    assert.match(data.error, /No hay un subagente "luke"/);

    // Con un subagente creado, la mencion se acepta (y el turno corre).
    await fetch(`${base}/api/agents/luke`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ name: 'Luke', description: 'Revisor', body: 'Mirá el diff.' }),
    });
    res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ input: '@luke revisá el PR', model: 'm' }),
    });
    assert.equal(res.status, 200, 'con el subagente creado la mencion corre');
    // El SSE se consume para que el turno termine y el server quede limpio.
    await res.text();

    // Un texto con arroba que no es mencion sigue funcionando igual.
    res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ input: 'escribime a luke@ejemplo.com', model: 'm' }),
    });
    assert.equal(res.status, 200, 'un email no es una mencion');
    await res.text();
  } finally {
    await instance.close();
  }
});
