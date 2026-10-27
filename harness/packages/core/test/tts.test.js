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

/** WebSocket falso: `guion` dice que hace cada intento ('error' o 'audio'). */
function mockWebSocket(guion) {
  const original = globalThis.WebSocket;
  let intentos = 0;
  globalThis.WebSocket = class {
    constructor() {
      this.listeners = new Map();
      this.binaryType = 'arraybuffer';
      const paso = guion[Math.min(intentos, guion.length - 1)];
      intentos += 1;
      setTimeout(() => {
        // 'fallo' nunca llega a abrirse (fallo de transporte); 'error' abre la
        // conexion y recien ahi falla (el servicio rechaza algo).
        if (paso !== 'fallo') this.fire('open', {});
        if (paso === 'error' || paso === 'fallo') {
          this.fire('error', {});
          return;
        }
        this.fire('message', new TextEncoder().encode('Path:audio\r\nFRAME').buffer);
        this.fire('message', 'X-RequestId:1\r\nPath:turn.end\r\n');
      }, 0);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener() {}
    send() {}
    close() {
      this.fire('close', {});
    }
    fire(type, arg) {
      for (const fn of this.listeners.get(type) ?? []) fn({ data: arg, message: 'fake' });
    }
  };
  return {
    get intentos() {
      return intentos;
    },
    restaurar: () => {
      globalThis.WebSocket = original;
    },
  };
}

test('sintetizar reintenta un fallo de conexion y devuelve el audio', async () => {
  const mock = mockWebSocket(['fallo', 'audio']);
  try {
    const mp3 = await sintetizar('hola', { pausaReintentoMs: 5 });
    assert.equal(mp3.toString(), 'FRAME');
    assert.equal(mock.intentos, 2);
  } finally {
    mock.restaurar();
  }
});

test('sintetizar no reintenta cuando el fallo es del propio servicio', async () => {
  // Con la conexion abierta el servicio ya decidio: volver a conectar sirve
  // para un corte de red, no para un rechazo.
  const mock = mockWebSocket(['error']);
  try {
    await assert.rejects(() => sintetizar('hola', { reintentos: 5, pausaReintentoMs: 5 }), /WebSocket/);
    assert.equal(mock.intentos, 1);
  } finally {
    mock.restaurar();
  }
});

test('sintetizar no reintenta si el usuario cancela', async () => {
  const mock = mockWebSocket(['fallo']);
  const controller = new AbortController();
  try {
    const enCurso = sintetizar('hola', { reintentos: 5, pausaReintentoMs: 5, signal: controller.signal });
    controller.abort();
    await assert.rejects(() => enCurso, /cancel/);
    assert.ok(mock.intentos <= 1, `intentos: ${mock.intentos}`);
  } finally {
    mock.restaurar();
  }
});
