// `/evaluar-agents`: el informe que se dibuja en el chat y el prompt que recibe
// el modelo. Puro: no toca DOM ni red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  INSTRUCTION_TRUNCATION_BYTES,
  agentsReportMarkdown,
  agentsSplitPrompt,
  heaviestSections,
} from '../public/agentsReport.js';

const section = (heading, bytes, startLine, level = 2) => ({
  heading,
  level,
  startLine,
  endLine: startLine + 10,
  lines: 11,
  bytes,
  tokens: Math.round(bytes / 4),
});

const report = {
  cwd: 'C:/proyecto',
  bytes: 120 * 1024,
  tokens: 30000,
  percent: 12.5,
  level: 'strong',
  limits: { tokens: 8000, hardTokens: 16000, contextPercent: 10 },
  files: [
    {
      file: 'AGENTS.md',
      bytes: 120 * 1024,
      tokens: 30000,
      lines: 2400,
      fences: 30,
      duplicates: ['Build'],
      sections: [
        section('(entrada)', 2000, 1, 0),
        section('Build', 20 * 1024, 10),
        section('Consola | web', 80 * 1024, 500),
      ],
    },
  ],
  rules: [{ id: '.tamnora/rules/api.md', name: 'api', paths: ['server/**'] }],
  warning: null,
};

test('heaviestSections ordena por peso y deja afuera la entrada', () => {
  const heavy = heaviestSections(report.files[0].sections);
  assert.deepEqual(
    heavy.map((item) => item.heading),
    ['Consola | web', 'Build']
  );
  assert.equal(heaviestSections(report.files[0].sections, 1).length, 1);
});

test('heaviestSections prefiere las hojas del arbol y no el `##` que las contiene', () => {
  const file = {
    ...report.files[0],
    tree: [
      { heading: 'Todo', level: 2, startLine: 1, bytes: 100000, tokens: 25000, leaf: false },
      { heading: 'A', level: 3, startLine: 10, bytes: 60000, tokens: 15000, leaf: true },
      { heading: 'B', level: 3, startLine: 100, bytes: 30000, tokens: 7500, leaf: true },
    ],
  };
  assert.deepEqual(
    heaviestSections(file).map((item) => item.heading),
    ['A', 'B']
  );
});

test('el informe muestra el peso, la ventana, el corte de 64 KiB y las secciones', () => {
  const md = agentsReportMarkdown(report);
  assert.match(md, /demasiado grandes/);
  assert.match(md, /120 KB/);
  assert.match(md, /30\.000 tokens/);
  assert.match(md, /12,5 % de la ventana/);
  assert.match(md, /2\.400 líneas/);
  // 120 KiB - 64 KiB: se pierde el 47 %.
  assert.match(md, /64 KiB se come el \*\*47 %\*\*/);
  // La barra del titulo se escapa para no romper la tabla.
  assert.match(md, /Consola \\\| web/);
  assert.match(md, /Reglas por path declaradas/);
});

test('un archivo sano no promete un plan', () => {
  const md = agentsReportMarkdown({
    bytes: 4 * 1024,
    tokens: 1000,
    percent: null,
    level: 'ok',
    files: [{ file: 'AGENTS.md', bytes: 4 * 1024, tokens: 1000, lines: 80, fences: 2, sections: [] }],
    rules: [],
  });
  assert.match(md, /tamaño sano/);
  assert.doesNotMatch(md, /Siguiente paso/);
  assert.doesNotMatch(md, /64 KiB/);
});

test('el prompt de plan pide no escribir y trae los numeros medidos', () => {
  const prompt = agentsSplitPrompt(report);
  assert.match(prompt, /sin escribir nada todavía/);
  assert.match(prompt, /No edites ni crees archivos hasta que te dé el OK/);
  assert.match(prompt, /120 KB/);
  assert.match(prompt, /«Consola \| web» \(desde la línea 500/);
  assert.match(prompt, /\.tamnora\/rules\/api\.md/);
  assert.match(prompt, /show_plan/);
});

test('el prompt de aplicar escribe y pide no perder contenido', () => {
  const prompt = agentsSplitPrompt(report, { apply: true });
  assert.match(prompt, /Aprobé el plan/);
  assert.match(prompt, /No borres contenido/);
  assert.match(prompt, /docs\/<tema>\.md/);
  assert.doesNotMatch(prompt, /No edites ni crees archivos/);
});

test('el umbral de truncado es 64 KiB', () => {
  assert.equal(INSTRUCTION_TRUNCATION_BYTES, 65536);
});
