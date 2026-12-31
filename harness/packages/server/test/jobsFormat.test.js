// La parte pura de los trabajos en segundo plano: el texto de la barra y el del
// comando `/jobs`. Sin DOM, como el resto de los formateadores de la consola.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jobElapsed, jobText, jobsReport } from '../public/jobsFormat.js';

const AHORA = 1_700_000_000_000;

test('jobElapsed escribe segundos, minutos y horas', () => {
  assert.equal(jobElapsed(AHORA - 12_000, AHORA), '12s');
  assert.equal(jobElapsed(AHORA - 185_000, AHORA), '3m 05s');
  assert.equal(jobElapsed(AHORA - 3_720_000, AHORA), '1h 02m');
  assert.equal(jobElapsed(AHORA, AHORA), '0s');
  // Un reloj del server adelantado no puede dar tiempo negativo.
  assert.equal(jobElapsed(AHORA + 5000, AHORA), '0s');
  assert.equal(jobElapsed(undefined, AHORA), '0s');
});

test('jobText dice tiempo, agente y si escribe o solo lee', () => {
  const plan = jobText({ startedAt: AHORA - 5000, agent: 'luke', mode: 'plan' }, AHORA);
  assert.equal(plan, '5s · luke · solo lectura');
  const adhoc = jobText({ startedAt: AHORA - 5000, agent: null, mode: 'agent' }, AHORA);
  assert.equal(adhoc, '5s · escribe', 'sin agente del catalogo no inventa un nombre');
});

test('jobsReport lista activos, ultimos y topes', () => {
  const texto = jobsReport(
    {
      active: [
        { id: 'abcdef1234567890', title: 'revisar facturas', startedAt: AHORA - 30_000, agent: 'luke', mode: 'plan' },
      ],
      recent: [
        { title: 'informe de ventas', status: 'done', stopReason: null },
        { title: 'cotizacion', status: 'aborted', stopReason: 'aborted' },
        { title: 'cierre', status: 'error', stopReason: 'max_rounds' },
      ],
      limits: { maxActive: 2, maxPerTurn: 3 },
    },
    AHORA
  );
  assert.match(texto, /activos \(1\)/);
  assert.match(texto, /\*\*revisar facturas\*\* — 30s · luke · solo lectura/);
  assert.match(texto, /`abcdef12`/, 'el id corto para poder pararlo');
  assert.match(texto, /✓ informe de ventas/);
  assert.match(texto, /■ detenido cotizacion/);
  assert.match(texto, /✗ error cierre \(max_rounds\)/);
  assert.match(texto, /2 activos por sesión · 3 por turno/);
  assert.match(texto, /\/jobs stop/);

  const vacio = jobsReport({ active: [], recent: [], limits: {} }, AHORA);
  assert.match(vacio, /No hay trabajos activos\./);
  assert.match(vacio, /sin tope activos por sesión/);
});
