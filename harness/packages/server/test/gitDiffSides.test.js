// Diff lado a lado del modal de git: el parseo del diff unificado (puro) y que
// las dos vistas se puedan alternar en la consola de verdad.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { captureScreenshot, findBrowserPath } from '../../core/src/browser/index.js';
import { defaultDiffView, parseUnifiedDiff } from '../public/diffView.js';
import { HAS_GIT, gitInit, startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());

const DIFF = [
  'diff --git a/a.txt b/a.txt',
  'index 111..222 100644',
  '--- a/a.txt',
  '+++ b/a.txt',
  '@@ -1,4 +1,4 @@',
  ' uno',
  '-dos viejo',
  '+dos nuevo',
  ' tres',
  ' cuatro',
].join('\n');

test('el diff unificado se parte en filas enfrentadas con sus numeros', () => {
  const { rows, stats } = parseUnifiedDiff(DIFF);
  assert.deepEqual(stats, { add: 1, del: 1 });

  const meta = rows.filter((r) => r.kind === 'meta');
  assert.equal(meta.length, 4, 'cabeceras del diff');
  const hunk = rows.find((r) => r.kind === 'hunk');
  assert.equal(hunk.text, '@@ -1,4 +1,4 @@');

  const contenido = rows.filter((r) => r.kind === 'row');
  assert.equal(contenido.length, 4);

  // El borrado y su reemplazo van en la misma fila: eso es el lado a lado.
  const par = contenido[1];
  assert.deepEqual(par.left, { no: 2, text: 'dos viejo', kind: 'del' });
  assert.deepEqual(par.right, { no: 2, text: 'dos nuevo', kind: 'add' });

  assert.deepEqual(contenido[0].left, { no: 1, text: 'uno', kind: 'eq' });
  assert.deepEqual(contenido[0].right, { no: 1, text: 'uno', kind: 'eq' });
  assert.deepEqual(contenido[3].left, { no: 4, text: 'cuatro', kind: 'eq' });
});

test('sin pareja, la celda que falta es un hueco (archivo nuevo o borrado)', () => {
  const nuevo = parseUnifiedDiff(['@@ -0,0 +1,2 @@', '+uno', '+dos'].join('\n'));
  const filas = nuevo.rows.filter((r) => r.kind === 'row');
  assert.equal(filas.length, 2);
  assert.equal(filas[0].left.kind, 'gap');
  assert.equal(filas[0].left.no, null);
  assert.deepEqual(filas[0].right, { no: 1, text: 'uno', kind: 'add' });

  const borrado = parseUnifiedDiff(['@@ -1,2 +0,0 @@', '-uno', '-dos'].join('\n'));
  const fuera = borrado.rows.filter((r) => r.kind === 'row');
  assert.equal(fuera[0].right.kind, 'gap');
  assert.deepEqual(fuera[1].left, { no: 2, text: 'dos', kind: 'del' });
});

test('mas borrados que agregados: los sobrantes quedan con el hueco a la derecha', () => {
  const { rows } = parseUnifiedDiff(['@@ -5,3 +5,1 @@', '-a', '-b', '-c', '+z'].join('\n'));
  const filas = rows.filter((r) => r.kind === 'row');
  assert.equal(filas.length, 3);
  assert.equal(filas[0].right.text, 'z');
  assert.equal(filas[1].right.kind, 'gap');
  assert.equal(filas[2].right.kind, 'gap');
  assert.equal(filas[2].left.text, 'c');
});

test('un diff vacio o sin cambios no inventa filas', () => {
  assert.deepEqual(parseUnifiedDiff(''), { rows: [], stats: { add: 0, del: 0 } });
  assert.deepEqual(parseUnifiedDiff(null).rows, []);
});

test('dos columnas solo cuando hay ancho para leerlas', () => {
  assert.equal(defaultDiffView(1280), 'sides');
  assert.equal(defaultDiffView(390), 'unified');
  assert.equal(defaultDiffView(820), 'unified');
  assert.equal(defaultDiffView(821), 'sides');
});

/** Abre el modal de git con un archivo modificado y mide las dos vistas. */
const MEDIR = `(async () => {
  const ex = await import('/explorer.js');
  await ex.openGitDiff({ path: 'a.txt', status: 'modified' }, false);
  await new Promise((r) => setTimeout(r, 400));
  const sides = document.querySelector('#git-diff-sides');
  const unified = document.querySelector('#git-diff');
  const celda = (n) => {
    if (!n) return null;
    const box = n.getBoundingClientRect();
    return { width: Math.round(box.width), right: Math.round(box.right), visible: box.width > 0 };
  };
  const out = {
    vista: ex.currentGitDiffView(),
    filas: sides.querySelectorAll('.diff-row').length,
    agregadas: sides.querySelectorAll('.diff-cell.diff-add').length,
    borradas: sides.querySelectorAll('.diff-cell.diff-del').length,
    hunk: sides.querySelectorAll('.diff-hunk').length,
    sides: celda(sides),
    unified: celda(unified),
    desborde: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
  document.querySelector('#git-view-unified').click();
  await new Promise((r) => setTimeout(r, 120));
  out.vistaTrasClick = ex.currentGitDiffView();
  out.unifiedTrasClick = celda(unified);
  out.sidesTrasClick = celda(sides);
  document.querySelector('#git-view-sides').click();
  await new Promise((r) => setTimeout(r, 120));
  out.vuelta = ex.currentGitDiffView();
  return out;
})()`;

function repo() {
  const cwd = mkdtempSync(path.join(tmpdir(), 'tamnora-diff-'));
  writeFileSync(path.join(cwd, 'a.txt'), 'uno\ndos viejo\ntres\ncuatro\n');
  gitInit(cwd);
  execFileSync('git', ['add', '.'], { cwd });
  execFileSync('git', ['commit', '-qm', 'inicial'], { cwd });
  writeFileSync(path.join(cwd, 'a.txt'), 'uno\ndos nuevo\ntres\ncuatro\n');
  return cwd;
}

test(
  'el modal de git muestra el diff lado a lado y alterna con el unificado',
  { skip: !HAY_NAVEGADOR || !HAS_GIT ? 'sin navegador o sin git' : false, timeout: 90000 },
  async () => {
    const cwd = repo();
    const { instance, base } = await startServer({ cwd });
    try {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 1280,
        height: 800,
        waitMs: 300,
        timeoutMs: 40000,
        preScript: MEDIR,
      });
      const r = shot.preScriptResult;
      assert.ok(r, 'el recorrido no devolvio medidas');

      assert.equal(r.vista, 'sides', 'en escritorio arranca lado a lado');
      assert.equal(r.hunk, 1);
      assert.equal(r.borradas, 1);
      assert.equal(r.agregadas, 1);
      assert.ok(r.sides.visible, 'la vista lado a lado se ve');
      assert.equal(r.unified.visible, false, 'el unificado arranca oculto');

      assert.equal(r.vistaTrasClick, 'unified');
      assert.ok(r.unifiedTrasClick.visible, 'el unificado se ve al elegirlo');
      assert.equal(r.sidesTrasClick.visible, false);
      assert.equal(r.vuelta, 'sides');

      assert.ok(r.desborde <= 1, `la pagina desborda ${r.desborde}px`);

      const errores = shot.consoleErrors.filter((e) => !/favicon/i.test(e.text));
      assert.deepEqual(errores.map((e) => e.text), []);
    } finally {
      await instance.close();
    }
  }
);

test(
  'en el telefono el diff arranca unificado y no desborda',
  { skip: !HAY_NAVEGADOR || !HAS_GIT ? 'sin navegador o sin git' : false, timeout: 90000 },
  async () => {
    const cwd = repo();
    const { instance, base } = await startServer({ cwd });
    try {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 390,
        height: 740,
        waitMs: 300,
        timeoutMs: 40000,
        preScript: MEDIR,
      });
      const r = shot.preScriptResult;
      assert.ok(r, 'el recorrido no devolvio medidas');
      assert.equal(r.vista, 'unified', 'en 390 px no entran dos columnas');
      assert.ok(r.unified.visible);
      assert.ok(r.desborde <= 1, `la pagina desborda ${r.desborde}px`);
      // Alternar a mano sigue disponible: no se esconde la opcion.
      assert.equal(r.vistaTrasClick, 'unified');
      assert.equal(r.vuelta, 'sides');
    } finally {
      await instance.close();
    }
  }
);
