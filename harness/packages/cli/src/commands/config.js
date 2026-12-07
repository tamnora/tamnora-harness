import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  appConfigPath,
  databasePath,
  exportConfig,
  homeDir,
  importConfig,
  Store,
} from '../../../core/src/index.js';
import { parse } from '../lib/util.js';
import { applyHomeOverride, stopRunningServer } from '../lib/daemon.js';

const DEFAULT_FILE = 'tamnora-config.json';

const OPTIONS = {
  home: { type: 'string' },
  out: { type: 'string', short: 'o' },
  'with-secrets': { type: 'boolean' },
  stdout: { type: 'boolean' },
  'dry-run': { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

export async function configCommand(argv) {
  const { values, positionals } = parse(argv, OPTIONS);
  if (values.help) {
    printHelp();
    return 0;
  }
  applyHomeOverride(values);

  const sub = (positionals[0] || 'path').toLowerCase();
  const target = positionals[1] || values.out;

  if (sub === 'export') return doExport(values, target);
  if (sub === 'import') return doImport(values, target);
  if (sub === 'path') {
    printPaths();
    return 0;
  }
  printHelp();
  return 1;
}

function withStore(fn) {
  const store = new Store(databasePath());
  try {
    return fn(store);
  } finally {
    store.close();
  }
}

function doExport(values, target) {
  const data = withStore((store) => exportConfig({ store, withSecrets: Boolean(values['with-secrets']) }));
  const json = `${JSON.stringify(data, null, 2)}\n`;
  if (values.stdout || target === '-') {
    process.stdout.write(json);
    return 0;
  }
  const file = path.resolve(target || DEFAULT_FILE);
  writeFileSync(file, json);
  console.log(`Configuracion exportada a ${file}`);
  console.log(`  proveedores: ${data.providers.length}  ·  ajustes: ${Object.keys(data.settings).length}`);
  console.log(`  secretos: ${data.secrets ? 'incluidos' : 'enmascarados (usa --with-secrets para incluirlos)'}`);
  return 0;
}

function doImport(values, target) {
  if (!target) {
    console.error('Falta el archivo: tamnora config import <archivo.json>');
    return 1;
  }
  const file = path.resolve(target);
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    console.error(`No pude leer ${file}: ${error.message}`);
    return 1;
  }

  const dryRun = Boolean(values['dry-run']);
  if (!dryRun && stopRunningServer()) {
    console.log('Habia un server corriendo; lo detuve para aplicar los cambios.');
  }

  let summary;
  try {
    summary = withStore((store) => importConfig(store, data, { dryRun }));
  } catch (error) {
    console.error(error.message);
    return 1;
  }

  if (dryRun) {
    console.log('Simulacion (--dry-run): no se cambio nada.');
    printSummary(summary);
    return 0;
  }
  printSummary(summary);
  console.log('Volve a arrancar el server: tamnora server --start');
  return 0;
}

function printSummary(summary) {
  console.log(`Importado: ${summary.providers} proveedor(es), ${summary.settings} ajuste(s), app.json actualizado.`);
  if (summary.missingKeys.length) {
    console.log(`  Ojo: ${summary.missingKeys.join(', ')} quedaron sin API key (venian enmascaradas); cargalas en la consola.`);
  }
}

function printPaths() {
  console.log(`Casa de Tamnora : ${homeDir()}`);
  console.log(`  config app    : ${appConfigPath()}`);
  console.log(`  base de datos : ${databasePath()}`);
  console.log('  por proyecto  : <cwd>/tamnora.json y <cwd>/.tamnora/');
}

function printHelp() {
  console.log(`Uso: tamnora config <export|import|path> [archivo] [opciones]

Exporta o importa la configuracion de la casa (app.json + proveedores + ajustes).
No incluye sesiones, historial, MCP servers ni tareas programadas.

  export [archivo]     Vuelca la configuracion a JSON (default: ${DEFAULT_FILE})
  import <archivo>     Aplica el JSON sobre esta instalacion
  path                 Muestra donde vive la configuracion (default sin subcomando)

Opciones:
  --with-secrets       Incluye API keys y secretos reales (default: enmascarados)
  -o, --out <archivo>  Archivo de salida para export
  --stdout             Imprime el JSON por stdout (export)
  --dry-run            Muestra que haria el import sin escribir nada
  --home <path>        Casa de Tamnora (default: TAMNORA_HOME o datos del sistema)

Ejemplos:
  tamnora config export tamnora-config.json --with-secrets
  tamnora config import tamnora-config.json`);
}
