import { test } from 'node:test';
import assert from 'node:assert/strict';
import { streamSse, followRun, backoffDelay, linkSignals, delay } from '../public/runStream.js';

/** Arma una `fetch` falsa que devuelve los chunks indicados y despues se cuelga. */
function stubFetch(chunks, { status = 200, hang = true } = {}) {
  const queue = [...chunks];
  const enqueue = (controller) => {
    // Sin chunks pendientes el stream queda abierto y mudo: eso es justo lo que
    // el watchdog tiene que detectar, asi que no cerramos nada. Con `hang:false`
    // se cierra. `queueMicrotask` y no `setTimeout`: no deja timers colgados
    // entre tests.
    if (!queue.length) {
      if (!hang) controller.close();
      return;
    }
    controller.enqueue(new TextEncoder().encode(queue.shift()));
    queueMicrotask(() => enqueue(controller));
  };
  return async (_url, options = {}) => {
    if (status !== 200) {
      return {
        ok: false,
        status,
        statusText: 'Error',
        json: async () => ({ error: 'no autorizado' }),
      };
    }
    // Un fetch real aborta el body cuando se dispara la senal: hay que
    // reproducirlo o el watchdog no puede cortar el `reader.read()`.
    const body = new ReadableStream({
      start(controller) {
        const stop = () => controller.error(new DOMException('Aborted', 'AbortError'));
        if (options.signal?.aborted) return stop();
        options.signal?.addEventListener('abort', stop, { once: true });
        enqueue(controller);
      },
    });
    return { ok: true, status: 200, body };
  };
}

test('entrega los frames parseados y recuerda el ultimo id', async () => {
  const frames = [];
  await streamSse('/x', { fetchImpl: stubFetch(['event: start\ndata: {"a":1}\nid: 7\n\n: ping\n\nevent: done\ndata: {}\nid: 9\n\n'], { hang: false }) }, (event, data, id) => {
    frames.push([event, data, id]);
  });
  assert.deepEqual(frames, [
    ['start', { a: 1 }, '7'],
    ['done', {}, '9'],
  ]);
});

test('usa el fetch global cuando no se pasa fetchImpl', async () => {
  // La consola nunca pasa fetchImpl. Si el default se rompe, todos los streams
  // fallan con TypeError y followRun los reintenta para siempre.
  const original = globalThis.fetch;
  let called = false;
  globalThis.fetch = async (url) => {
    called = true;
    assert.equal(url, '/api/events');
    return { ok: true, status: 200, body: new ReadableStream({ start: (c) => c.close() }) };
  };
  try {
    const frames = [];
    await streamSse('/api/events', {}, (event, data) => frames.push([event, data]));
    assert.equal(called, true);
    assert.deepEqual(frames, []);
  } finally {
    globalThis.fetch = original;
  }
});

test('tolera frames partidas entre varios chunks', async () => {
  const frames = [];
  await streamSse('/x', { fetchImpl: stubFetch(['event: te', 'xt\ndata: {"b', '":2}\nid: 3\n\n'], { hang: false }) }, (event, data, id) => {
    frames.push([event, data, id]);
  });
  assert.deepEqual(frames, [['text', { b: 2 }, '3']]);
});

test('los comentarios de heartbeat no producen eventos', async () => {
  const frames = [];
  await streamSse('/x', { fetchImpl: stubFetch([': ping\n\n: ping\n\nevent: done\ndata: {}\n\n'], { hang: false }) }, (event) => {
    frames.push(event);
  });
  assert.deepEqual(frames, ['done']);
});

test('corta cuando el stream queda mudo y reporta el cursor', async () => {
  await assert.rejects(
    streamSse('/x', { silenceMs: 40, fetchImpl: stubFetch(['event: start\ndata: {}\nid: 12\n\n']) }, () => {}),
    (error) => {
      assert.equal(error.name, 'SilentStream');
      assert.equal(error.resumable, true);
      assert.equal(error.from, '12');
      return true;
    }
  );
});

test('propaga el status HTTP para distinguir un 409', async () => {
  await assert.rejects(
    streamSse('/x', { fetchImpl: stubFetch([], { status: 409 }) }, () => {}),
    (error) => {
      assert.equal(error.status, 409);
      assert.equal(error.message, 'no autorizado');
      return true;
    }
  );
});

test('el AbortError del caller no se reporta como stream mudo', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    streamSse('/x', { signal: controller.signal, fetchImpl: stubFetch([]) }, () => {}),
    (error) => error.name === 'AbortError'
  );
});

test('followRun reintenta con backoff creciente hasta terminar', async () => {
  const slept = [];
  let calls = 0;
  const result = await followRun({
    open: async (cursor) => {
      calls += 1;
      if (calls < 4) {
        const error = new Error('se corto');
        error.name = 'SilentStream';
        error.from = String(cursor + 10);
        throw error;
      }
      return { finished: true, cursor: 99 };
    },
    sleep: async (ms) => {
      slept.push(ms);
    },
  });
  assert.equal(calls, 4);
  assert.deepEqual(slept, [1000, 2000, 4000]);
  assert.equal(result.finished, true);
  assert.equal(result.cursor, 99);
});

test('followRun no reintenta un AbortError', async () => {
  let calls = 0;
  await assert.rejects(
    followRun({
      open: async () => {
        calls += 1;
        throw new DOMException('Aborted', 'AbortError');
      },
      sleep: async () => {},
    }),
    (error) => error.name === 'AbortError'
  );
  assert.equal(calls, 1);
});

test('followRun respeta el limite de intentos', async () => {
  let calls = 0;
  await assert.rejects(
    followRun({
      attempts: 2,
      open: async () => {
        calls += 1;
        throw new Error('siempre falla');
      },
      sleep: async () => {},
    }),
    /siempre falla/
  );
  assert.equal(calls, 3);
});

test('followRun avisa el cursor que va a reanudar', async () => {
  const retries = [];
  await followRun({
    open: async (cursor) => {
      if (cursor === 0) {
        const error = new Error('murio');
        error.name = 'SilentStream';
        error.from = '55';
        throw error;
      }
      return { finished: true };
    },
    onRetry: (info) => retries.push([info.cursor, info.attempt]),
    sleep: async () => {},
  });
  assert.deepEqual(retries, [[55, 1]]);
});

test('un error del handler no se reintenta en bucle', async () => {
  // Si se confundiera con una caida del transporte, el sintoma seria un
  // "reconectando..." eterno que no dice nada del bug real.
  let calls = 0;
  const boom = await followRun({
    attempts: Infinity,
    open: async () => {
      calls += 1;
      const error = new Error('handler roto');
      error.eventHandler = true;
      throw error;
    },
    sleep: async () => {},
  }).catch((error) => error);
  assert.equal(calls, 1, 'no debe reintentar');
  assert.ok(boom.eventHandler, 'debe marcar el error como del handler');
});

test('un error del handler se propaga marcado', async () => {
  await assert.rejects(
    streamSse('/x', { fetchImpl: stubFetch(['event: text\ndata: {}\n\n'], { hang: false }) }, () => {
      throw new Error('se rompio el render');
    }),
    (error) => {
      assert.equal(error.message, 'se rompio el render');
      assert.equal(error.eventHandler, true);
      return true;
    }
  );
});

test('backoffDelay acota en el ultimo paso', () => {
  assert.equal(backoffDelay(0), 1000);
  assert.equal(backoffDelay(3), 8000);
  assert.equal(backoffDelay(99), 10000);
});

test('linkSignals aborta si cualquiera de las senales dispara', () => {
  const a = new AbortController();
  const b = new AbortController();
  const linked = linkSignals([a.signal, b.signal]);
  assert.equal(linked.signal.aborted, false);
  b.abort();
  assert.equal(linked.signal.aborted, true);
});

test('delay se corta cuando abortan', async () => {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 5);
  await assert.rejects(delay(5000, controller.signal), (error) => error.name === 'AbortError');
});