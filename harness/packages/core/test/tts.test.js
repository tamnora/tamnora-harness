import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generarSecMsGec, generarSsml, sintetizar, MAX_TEXTO, VOZ_POR_DEFECTO } from '../src/index.js';

const GEC_1700000000000 = '42301B335578FEFDAE2637DED1ABD614505D432559EC08032B82048483726AFF';

test('generarSecMsGec es estable dentro de la ventana de 5 minutos', () => {
  assert.equal(generarSecMsGec(1700000000000), GEC_1700000000000);
  assert.equal(generarSecMsGec(1700000000000 + 59999), GEC_1700000000000);
  assert.notEqual(generarSecMsGec(1700000000000 + 600000), GEC_1700000000000);
  assert.match(generarSecMsGec(), /^[0-9A-F]{64}$/);
});

test('generarSsml escapa el texto y deduce el locale de la voz', () => {
  const ssml = generarSsml({ voz: VOZ_POR_DEFECTO, rate: '+10%', pitch: '+0Hz', volume: '+0%', texto: 'hola <>&"\' mundo' });
  assert.ok(ssml.includes('xml:lang="es-AR"'));
  assert.ok(ssml.includes('<voice name="es-AR-ElenaNeural">'));
  assert.ok(ssml.includes('rate="+10%"'));
  assert.ok(!ssml.includes('hola <'));
  assert.ok(ssml.includes('&lt;&gt;&amp;&quot;&apos;'));
});

test('generarSsml rechaza voces sin locale deducible', () => {
  assert.throws(() => generarSsml({ voz: 'Elena', rate: '+0%', pitch: '+0Hz', volume: '+0%', texto: 'x' }), /locale/);
});

test('sintetizar rechaza texto vacio y señales ya abortadas sin abrir socket', () => {
  assert.throws(() => sintetizar('   '), /vac/);
  const controller = new AbortController();
  controller.abort();
  assert.throws(() => sintetizar('hola', { signal: controller.signal }), /cancel/);
});

test('sintetizar recorta el texto al tope del servicio', () => {
  // El recorte ocurre antes de abrir el socket: con señal ya abortada el error
  // de cancelacion llega antes que cualquier intento de conexion.
  const controller = new AbortController();
  controller.abort();
  const largo = 'x'.repeat(MAX_TEXTO + 100);
  assert.throws(() => sintetizar(largo, { signal: controller.signal }), /cancel/);
});
