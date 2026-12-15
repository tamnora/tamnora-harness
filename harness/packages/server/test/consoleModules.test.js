// El grafo de imports de la consola (`public/`), verificado sin navegador.
//
// La consola no tiene tests de DOM: si un refactor borra un export, renombra una
// funcion o mueve una llamada a tiempo de evaluacion dentro de un ciclo, la
// suite no lo ve y el navegador se queda con la pantalla en blanco. Esto cierra
// ese hueco: valida que cada import resuelve a un export real y que los ciclos
// (chrome <-> chat, app <-> explorer) siguen seguros.
//
// Es analisis estatico sobre el texto: no importa el modulo, asi que no hace
// falta emular el DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

const lee = (archivo) => readFileSync(path.join(DIR, archivo), 'utf8');
const modulos = readdirSync(DIR).filter((f) => f.endsWith('.js'));

/** Nombres exportados de un modulo: `export function X`, `export { A, B }`, `export const`. */
function exportsDe(archivo) {
  const src = lee(archivo);
  const nombres = new Set();
  for (const m of src.matchAll(/export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g)) nombres.add(m[1]);
  for (const m of src.matchAll(/export\s+(?:const|let|var|class)\s+([A-Za-z_$][\w$]*)/g)) nombres.add(m[1]);
  // `export { a, b } from './x.js'` tambien expone esos nombres.
  for (const m of src.matchAll(/export\s*\{([^}]*)\}\s*from\s*'[^']+'/g)) {
    for (const bruto of m[1].split(',')) {
      const nombre = bruto.trim().split(/\s+as\s+/).pop().trim();
      if (nombre) nombres.add(nombre);
    }
  }
  return nombres;
}

/** Imports relativos: `{ nombres, de }` por cada `import { ... } from './x.js'`. */
function importsDe(archivo) {
  const src = lee(archivo);
  const lista = [];
  for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*'(\.[^']+)'/g)) {
    const nombres = m[1]
      .split(',')
      .map((n) => n.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim())
      .filter(Boolean);
    const de = path.basename(m[2]);
    lista.push({ nombres, de });
  }
  return lista;
}

const exportsPorModulo = new Map(modulos.map((m) => [m, exportsDe(m)]));
const importsPorModulo = new Map(modulos.map((m) => [m, importsDe(m)]));

/**
 * Copia del source con cadenas, comentarios y literales regex **vaciados**
 * (mismos largos y saltos de linea). Contar llaves/parentesis o buscar llamadas
 * sobre esta copia no se confunde con un `}` de un string, un `(` de un
 * comentario ni con los grupos de un regex. Los templates se vacian enteros
 * salvo sus interpolaciones (`${...}`, que es codigo real): un barrido naive
 * cierra en el backtick del template anidado (`${x.map((v) => `${v}`)}`) y
 * desbalancea todo lo que viene despues.
 */
function sinCadenas(src) {
  const out = [...src];
  const vaciar = (i) => {
    if (out[i] !== '\n') out[i] = ' ';
    return i + 1;
  };
  // Un `/` abre regex salvo que venga de un valor (division): `a / b` vs
  // `return /re/`, `if (/re/)`, `x = /re/`.
  const TRAS_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'delete', 'void', 'new', 'do', 'else', 'yield', 'await', 'case']);
  const PUNCT_REGEX = new Set(['(', '[', '{', '=', ':', ',', ';', '!', '?', '&', '|', '+', '-', '*', '%', '^', '~', '<', '>', '']);
  let ultimaPalabra = '';
  let ultimoChar = '';

  function plantilla(i) {
    while (i < src.length) {
      const c = src[i];
      if (c === '\\') i = vaciar(vaciar(i));
      else if (c === '`') return vaciar(i);
      else if (c === '$' && src[i + 1] === '{') {
        i = vaciar(vaciar(i));
        i = codigo(i, true);
        if (i < src.length) i = vaciar(i);
      } else i = vaciar(i);
    }
    return i;
  }

  function literarRegex(i) {
    let enClase = false;
    i = vaciar(i);
    while (i < src.length && src[i] !== '\n') {
      const c = src[i];
      if (c === '\\') {
        i = vaciar(vaciar(i));
        continue;
      }
      if (c === '[') enClase = true;
      else if (c === ']') enClase = false;
      else if (c === '/' && !enClase) return vaciar(i) + saltarFlags(i + 1);
      i = vaciar(i);
    }
    return i + saltarFlags(i);
  }

  function saltarFlags(i) {
    let j = i;
    while (j < src.length && /[a-z]/i.test(src[j])) j = vaciar(j);
    return j - i;
  }

  function codigo(i, cierraInterp) {
    let prof = 0;
    while (i < src.length) {
      const c = src[i];
      const dos = src[i + 1];
      if (c === '/' && dos === '/') {
        while (i < src.length && src[i] !== '\n') i = vaciar(i);
        continue;
      }
      if (c === '/' && dos === '*') {
        i = vaciar(vaciar(i));
        while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i = vaciar(i);
        if (i < src.length) i = vaciar(vaciar(i));
        continue;
      }
      if (c === '"' || c === "'") {
        i = vaciar(i);
        while (i < src.length && src[i] !== c) i = src[i] === '\\' ? vaciar(vaciar(i)) : vaciar(i);
        if (i < src.length) i = vaciar(i);
        ultimaPalabra = '';
        ultimoChar = ')';
        continue;
      }
      if (c === '`') {
        i = plantilla(vaciar(i));
        ultimaPalabra = '';
        ultimoChar = ')';
        continue;
      }
      const trasPalabra = ultimaPalabra && ultimoChar === ultimaPalabra[ultimaPalabra.length - 1];
      const abreRegex = trasPalabra ? TRAS_REGEX.has(ultimaPalabra) : PUNCT_REGEX.has(ultimoChar);
      if (c === '/' && abreRegex) {
        i = literarRegex(i);
        ultimaPalabra = '';
        ultimoChar = ')';
        continue;
      }
      if (cierraInterp) {
        if (c === '{') prof += 1;
        else if (c === '}') {
          if (prof === 0) return i; // el `}` de cierre lo vacia el llamador
          prof -= 1;
        }
      }
      if (/[A-Za-z0-9_$]/.test(c)) {
        ultimaPalabra += c;
        ultimoChar = c;
      } else if (!/\s/.test(c)) {
        ultimaPalabra = '';
        ultimoChar = c;
      }
      i += 1;
    }
    return i;
  }

  codigo(0, false);
  return out.join('');
}

/**
 * Statements de nivel superior de un modulo, agrupando por balance de llaves y
 * parentesis. Asi `const x = f();` sale como un statement, y un
 * `addEventListener(...)` con un callback multilinea tambien. El texto se
 * devuelve crudo (para los mensajes de error) pero el balance se cuenta sobre
 * `sinCadenas`, que preserva largos y offsets.
 */
function statementsTopLevel(src, limpio = sinCadenas(src)) {
  const stmts = [];
  let actual = '';
  let inicio = 0;
  let llaves = 0;
  let corchetes = 0;
  let parentesis = 0;
  let pos = 0;
  for (const linea of src.matchAll(/[^\n]*(?:\r?\n|$)/g)) {
    if (!linea[0]) continue; // match vacio al final
    const texto = linea[0].replace(/\r?\n$/, '');
    if (!actual) inicio = pos;
    actual += `${actual ? '\n' : ''}${texto}`;
    for (const c of limpio.slice(pos, pos + texto.length)) {
      if (c === '{') llaves += 1;
      else if (c === '}') llaves -= 1;
      else if (c === '[') corchetes += 1;
      else if (c === ']') corchetes -= 1;
      else if (c === '(') parentesis += 1;
      else if (c === ')') parentesis -= 1;
    }
    pos += linea[0].length;
    if (llaves <= 0 && corchetes <= 0 && parentesis <= 0) {
      if (actual.trim()) stmts.push({ texto: actual, inicio });
      actual = '';
      llaves = 0;
      corchetes = 0;
      parentesis = 0;
    }
  }
  if (actual.trim()) stmts.push({ texto: actual, inicio });
  return stmts;
}

/**
 * Quita del statement lo que se ejecuta **despues** del arranque: cuerpos de
 * callbacks (`=> {...}`, `=> expr`, `function () {...}`) y literales de datos
 * (`= [...]`, `= {...}`), que a lo sumo guardan referencias. Lo que queda es lo
 * que se evalua al cargar el modulo.
 */
function sinDiferidos(stmt) {
  const s = sinCadenas(stmt).replace(/\r?\n/g, ' ');
  // `s.slice(i)` en cada vuelta hacia el barrido cuadratico (61 s con los
  // modulos de hoy): los cortes se buscan por indice.
  const FN = /\bfunction\b\s*[\w$]*\s*\([^)]*\)\s*\{/y;
  const saltear = (desde) => {
    let j = desde;
    while (j < s.length && /\s/.test(s[j])) j += 1;
    return j;
  };
  let out = '';
  let i = 0;
  const cortarBloque = (desde) => {
    // Corta hasta el cierre balanceado de `{`/`[` abierto en `desde - 1`.
    let prof = 1;
    let j = desde;
    while (j < s.length) {
      const c = s[j];
      if (c === '{' || c === '[') prof += 1;
      else if (c === '}' || c === ']') {
        prof -= 1;
        if (prof === 0) return j + 1;
      }
      j += 1;
    }
    return j;
  };
  while (i < s.length) {
    const c = s[i];
    if (c === '=' && s[i + 1] === '>') {
      const inicio = saltear(i + 2);
      // arrow de expression: su cuerpo corre al invocarlo
      if (s[inicio] === '{' || s[inicio] === '[') i = cortarBloque(inicio + 1);
      else i = s.length;
      continue;
    }
    if (c === 'f') {
      FN.lastIndex = i;
      const fn = FN.exec(s);
      if (fn) {
        out += fn[0].slice(0, -1);
        i = cortarBloque(i + fn[0].length);
        continue;
      }
    }
    if (c === '=') {
      const inicio = saltear(i + 1);
      if (s[inicio] === '[' || s[inicio] === '{') {
        out += '=';
        i = cortarBloque(inicio + 1);
        continue;
      }
    }
    out += c;
    i += 1;
  }
  return out;
}

/**
 * Profundidad de llaves en cada posicion (para saber si un statement es de nivel
 * 0). Se calcula una vez por modulo: recalcularla por statement volvia el
 * analisis cuadratico (61 s con los modulos de hoy).
 */
function profundidades(limpio) {
  const out = new Int32Array(limpio.length + 1);
  let prof = 0;
  for (let i = 0; i < limpio.length; i += 1) {
    out[i] = prof;
    if (limpio[i] === '{') prof += 1;
    else if (limpio[i] === '}') prof -= 1;
  }
  out[limpio.length] = prof;
  return out;
}

test('cada import de la consola resuelve a un export real', () => {
  const rotos = [];
  for (const [modulo, imports] of importsPorModulo) {
    for (const { nombres, de } of imports) {
      if (!exportsPorModulo.has(de)) {
        rotos.push(`${modulo}: importa de "${de}", que no existe`);
        continue;
      }
      const expuestos = exportsPorModulo.get(de);
      for (const nombre of nombres) {
        if (!expuestos.has(nombre)) rotos.push(`${modulo}: "${nombre}" no existe en ${de}`);
      }
    }
  }
  assert.deepEqual(rotos, [], `imports rotos:\n  ${rotos.join('\n  ')}`);
});

test('los ciclos de la consola son seguros (nada se usa en tiempo de evaluacion)', () => {
  // Construye el grafo dirigido y busca ciclos.
  const grafo = new Map(modulos.map((m) => [m, [...new Set(importsPorModulo.get(m).map((i) => i.de))].filter((d) => exportsPorModulo.has(d))]));
  const ciclos = [];
  const camino = [];
  const enCamino = new Set();
  const visitado = new Set();

  const dfs = (nodo) => {
    if (enCamino.has(nodo)) {
      const desde = camino.indexOf(nodo);
      ciclos.push([...camino.slice(desde), nodo].join(' -> '));
      return;
    }
    if (visitado.has(nodo)) return;
    visitado.add(nodo);
    enCamino.add(nodo);
    camino.push(nodo);
    for (const vecino of grafo.get(nodo) ?? []) dfs(vecino);
    camino.pop();
    enCamino.delete(nodo);
  };
  for (const nodo of grafo.keys()) dfs(nodo);

  // Un ciclo es seguro mientras nadie USE un importado durante la evaluacion del
  // modulo. Las funciones y clases estan izadas, asi que referenciarlas en un
  // callback (`addEventListener('click', cerrar)`) es legal: corre despues. Lo
  // que rompe el ciclo es **invocarlas** en nivel superior.
  const enCiclo = new Set(ciclos.flatMap((c) => c.split(' -> ')));
  // `app.js` es el entry point: lo carga el HTML, asi que su codigo de nivel
  // superior corre cuando todo el grafo ya esta evaluado y no hay nada en la
  // zona muerta. Ciclo con el, pero inofensivo.
  const peligrosos = [];
  for (const miembro of enCiclo) {
    if (!miembro.endsWith('.js') || miembro === 'app.js') continue;
    const propios = new Set(importsPorModulo.get(miembro).filter((i) => enCiclo.has(i.de)).flatMap((i) => i.nombres));
    if (!propios.size) continue;
    const src = lee(miembro);
    const limpio = sinCadenas(src);
    const prof = profundidades(limpio);
    for (const { texto: stmt, inicio } of statementsTopLevel(src, limpio)) {
      // Solo nivel superior: dentro de un `switch` (los `case` de un comando) o
      // de una funcion el codigo corre despues, no al cargar.
      if (prof[inicio] !== 0) continue;
      // Fuera de callbacks y literales: lo que se ejecuta al cargar el modulo.
      const fuera = sinDiferidos(stmt);
      for (const nombre of propios) {
        if (new RegExp(`(^|[^\\w$.])${nombre}\\s*\\(`).test(fuera)) {
          peligrosos.push(`${miembro}: ${stmt.trim().replace(/\s+/g, ' ').slice(0, 70)}`);
        }
      }
    }
  }
  assert.deepEqual(peligrosos, [], `un ciclo invoca un importado en tiempo de evaluacion:\n  ${peligrosos.join('\n  ')}`);
  // Estos ciclos existen a proposito; si desaparecen, cambio el grafo y
  // conviene revisarlo a mano.
  assert.ok(ciclos.length > 0, 'no se encontraron ciclos: cambio el grafo, revisar a mano');
});

test('los modulos de la consola no exportan nombres repetidos entre si', () => {
  // Un `export function x` duplicado en dos modulos suele ser codigo movido dos
  // veces al partir un archivo grande.
  const visto = new Map();
  const duplicados = [];
  for (const [modulo, nombres] of exportsPorModulo) {
    for (const nombre of nombres) {
      if (visto.has(nombre)) duplicados.push(`${nombre}: ${visto.get(nombre)} y ${modulo}`);
      else visto.set(nombre, modulo);
    }
  }
  // `index`-style re-exports (chat.js re-exporta chatFormat.js) son esperados.
  const reexports = new Set();
  for (const [modulo] of importsPorModulo) {
    const src = lee(modulo);
    for (const m of src.matchAll(/export\s*\{([^}]*)\}\s*from/g)) {
      for (const bruto of m[1].split(',')) reexports.add(bruto.trim().split(/\s+as\s+/).pop().trim());
    }
  }
  assert.deepEqual(duplicados.filter((d) => !reexports.has(d.split(':')[0])), []);
});
