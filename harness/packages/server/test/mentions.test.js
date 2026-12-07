import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mentionDirective, parseMention, resolveMention } from '../src/lib/mentions.js';

const existe = (id) => ['luke', 'revisor'].includes(id);

test('parseMention saca la mencion y deja el pedido', () => {
  assert.deepEqual(parseMention('@luke revisá el PR', existe), {
    agent: 'luke',
    prompt: 'revisá el PR',
    texto: '@luke revisá el PR',
  });
  // En el medio de la frase.
  assert.equal(parseMention('dale, @luke mirá esto', existe).prompt, 'dale, mirá esto');
  // Sin distinguir mayusculas.
  assert.equal(parseMention('@LUKE mirá', existe).agent, 'luke');
});

test('parseMention no toca lo que no es un subagente', () => {
  assert.equal(parseMention('mandale un mail a luke@ejemplo.com', existe), null, 'el email no es mencion');
  assert.equal(parseMention('@todos revisen', existe), null, 'un id que no existe no se toma');
  assert.equal(parseMention('sin arroba', existe), null);
  assert.equal(parseMention('', existe), null);
  assert.equal(parseMention(null, existe), null);
});

test('resolveMention distingue "no hay" de "no existe"', () => {
  assert.equal(resolveMention('hola', existe), null);
  assert.equal(resolveMention('@luke mirá', existe).agent, 'luke');
  // Lo importante: un id desconocido se reporta, no se ignora en silencio.
  assert.deepEqual(resolveMention('@pepe mirá', existe), { desconocido: 'pepe' });
});

test('mentionDirective pide delegar en ese subagente', () => {
  const texto = mentionDirective('luke', 'revisá el PR');
  assert.match(texto, /task/);
  assert.match(texto, /agent: "luke"/);
  assert.match(texto, /revisá el PR/);
  assert.match(texto, /No lo hagas vos mismo/);
  // Sin pedido igual se delega, con una instruccion por defecto.
  assert.match(mentionDirective('luke', ''), /sin pedido/);
});
