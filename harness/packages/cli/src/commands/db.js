// Mantenimiento de la base global de la casa: ver cuanto ocupa, compactarla y
// podar historial viejo.
//
// Borrar historial no se deshace, asi que `--prune-days` **cuenta sin borrar**
// salvo que se pase `--yes`; el comando no adivina: dice que va a borrar y se
// planta. Y avisa si el server esta corriendo, porque SQLite no deja hacer
// VACUUM con otro proceso escribiendo.

import { Store, databasePath } from '../../../core/src/index.js';
import { parse } from '../lib/util.js';
import { readRuntime, stopRunningServer } from '../lib/daemon.js';

const OPTIONS = {
  stats: { type: 'boolean' },
  vacuum: { type: 'boolean' },
  'prune-days': { type: 'string' },
  yes: { type: 'boolean', short: 'y' },
  home: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
};

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

function serverRunning() {
  const rt = readRuntime();
  if (!rt) return false;
  try {
    process.kill(rt.pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function dbCommand(argv) {
  const { values } = parse(argv, OPTIONS);
  if (values.help) {
    printHelp();
    return 0;
  }
  if (values.home) process.env.TAMNORA_HOME = values.home;

  const file = databasePath();
  const store = new Store(file);
  try {
    if (values['prune-days']) {
      return await prune(store, file, values);
    }
    if (values.vacuum) {
      return vacuum(store, file);
    }
    return stats(store, file);
  } finally {
    store.close();
  }
}

function stats(store, file) {
  const s = store.stats();
  console.log(`base: ${file}`);
  console.log(`  tamano      ${mb(s.bytes)}  (${s.pages} paginas)`);
  console.log(`  recuperable ${mb(s.freeBytes)}  (${s.freePages} paginas libres)`);
  console.log(`  sesiones    ${s.sessions}`);
  console.log(`  mensajes    ${s.messages}`);
  console.log(`  eventos     ${s.events}`);
  console.log(`  subagentes  ${s.agents}`);
  if (s.freePages === 0) {
    console.log('\nNo hay paginas libres: `--vacuum` no recuperaria espacio. Lo que ocupa es historial.');
  } else {
    console.log(`\n\`tamnora db --vacuum\` recuperaria ~${mb(s.freeBytes)}.`);
  }
  return 0;
}

function vacuum(store, file) {
  if (serverRunning()) {
    console.error('El server esta corriendo: detenelo con `tamnora server --stop` y reintentá.');
    return 1;
  }
  const antes = store.stats();
  if (antes.freePages === 0) {
    console.log(`Nada que recuperar: ${mb(antes.bytes)} son datos, no espacio libre.`);
    return 0;
  }
  store.vacuum();
  const despues = store.stats();
  console.log(`${file}`);
  console.log(`  antes  ${mb(antes.bytes)}`);
  console.log(`  ahora  ${mb(despues.bytes)}  (-${mb(antes.bytes - despues.bytes)})`);
  return 0;
}

async function prune(store, file, values) {
  const days = Number(values['prune-days']);
  if (!Number.isFinite(days) || days <= 0) {
    console.error('--prune-days necesita un número de días mayor a 0.');
    return 1;
  }
  const plan = store.deleteSessionsOlderThan(days, { dryRun: true });
  if (!plan.sessions) {
    console.log(`No hay sesiones sin actividad hace más de ${days} días.`);
    return 0;
  }
  const desde = new Date(plan.cutoff).toISOString().slice(0, 10);
  console.log(`Sesiones sin actividad desde antes del ${desde}: ${plan.sessions}`);
  console.log(`  se borrarían ${plan.messages} mensajes, ${plan.events} eventos y ${plan.agents} subagentes`);

  if (!values.yes) {
    console.log('\nNo borré nada. Esto elimina historial y no se deshace:');
    console.log('  revisá el listado y volvé a correrlo con --yes si es lo que querés.');
    console.log(`  ${file}`);
    return 0;
  }

  if (serverRunning()) {
    // Un server escribiendo mientras se borra deja la base en un estado raro.
    console.log('El server estaba corriendo; lo detengo para podar.');
    stopRunningServer();
  }
  const hecho = store.deleteSessionsOlderThan(days, { dryRun: false });
  console.log(`\nborrado: ${hecho.sessions} sesiones, ${hecho.messages} mensajes, ${hecho.events} eventos, ${hecho.agents} subagentes`);
  const despues = store.stats();
  console.log(`ahora: ${mb(despues.bytes)}  (${despues.freePages} paginas libres)`);
  if (despues.freePages > 0) {
    console.log('Para achicar el archivo: `tamnora db --vacuum`.');
  }
  console.log('Las sesiones y el arranque del server siguen como estaban: volvé a levantarlo con `tamnora server --start`.');
  return 0;
}

function printHelp() {
  console.log(`Uso: tamnora db [--stats | --vacuum | --prune-days <n> [--yes]]

Mantenimiento de la base de la casa (SQLite con sesiones, mensajes y eventos).

  (sin args) | --stats   Cuánto ocupa y qué hay adentro
  --vacuum               Compacta el archivo (sólo si quedó espacio libre)
  --prune-days <n>       Sesiones sin actividad hace más de <n> días: cuenta sin
                         borrar; con --yes las borra (no se deshace)

Opciones:
  --yes, -y              Confirma el borrado de --prune-days
  --home <path>          Casa de Tamnora (default: TAMNORA_HOME o datos del sistema)`);
}
