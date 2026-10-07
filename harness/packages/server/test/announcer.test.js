import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fraseTool, fraseInicio, fraseFin, fraseError, createFiltroTools } from '../src/lib/announcer.js';

test('fraseTool arma verbos con el resumen de la tool', () => {
  assert.equal(fraseTool('read', 'src/app.js'), 'Leyendo src/app.js');
  assert.equal(fraseTool('write', 'a/b.txt'), 'Escribiendo a/b.txt');
  assert.equal(fraseTool('bash', 'npm test'), 'Ejecutando npm test');
  assert.equal(fraseTool('grep', '"foo" *.js'), 'Buscando "foo" *.js');
});

test('fraseTool sin resumen, tools mudas y MCP', () => {
  assert.equal(fraseTool('read', ''), 'Leyendo');
  assert.equal(fraseTool('desconocida', 'x'), '');
  assert.equal(fraseTool('git_status', ''), 'Mirando el estado de git');
  assert.equal(fraseTool('git_commit', 'feat: algo'), 'Commiteando: feat: algo');
  assert.equal(fraseTool('mcp__db__query', 'x'), 'Usando una herramienta de db');
});

test('fraseTool recorta frases largas sin cortar palabras', () => {
  const frase = fraseTool('bash', 'x'.repeat(400));
  assert.ok(frase.length <= 200, frase.length);
  assert.ok(frase.endsWith('…'));
});

test('fraseFin resume el cierre del turno', () => {
  assert.equal(fraseFin({ stopReason: 'aborted' }), 'Cancelado.');
  assert.match(fraseFin({ stopReason: 'end_turn', rounds: 3, toolCalls: 5, durationMs: 12000 }), /^Listo\. 3 rondas, 5 herramientas, 12 segundos\.$/);
  assert.equal(fraseFin({ stopReason: 'end_turn', rounds: 1, toolCalls: 0, durationMs: 500 }), 'Listo. Respondí sin usar herramientas.');
  assert.match(
    fraseFin({ stopReason: 'max_rounds', rounds: 8, toolCalls: 12, durationMs: 60000 }),
    /corte de seguridad tras 8 rondas, 60 segundos/
  );
  assert.match(fraseInicio(), /Empecé/);
  assert.match(fraseError(), /error/);
});

test('createFiltroTools deduplica y aplica la ventana entre frases', () => {
  const filtro = createFiltroTools({ minGapMs: 60000 });
  assert.equal(filtro('read', 'a.js'), 'Leyendo a.js');
  assert.equal(filtro('read', 'b.js'), '');
  assert.equal(filtro('write', 'b.js'), '');
  const ahora = Date.now();
  const original = Date.now;
  Date.now = () => ahora + 61000;
  try {
    assert.equal(filtro('write', 'b.js'), 'Escribiendo b.js');
  } finally {
    Date.now = original;
  }
});
