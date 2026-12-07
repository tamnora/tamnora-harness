// autoskills.sh: instalar las skills curadas para el stack del proyecto.
//
// autoskills **no es una API**: es un CLI de npm (`npx autoskills`) que detecta el
// stack y escribe las skills en el proyecto. Asi que aca no lo reimplementamos:
// se corre tal cual, mostrando antes que va a hacer.
//
// Lo que agregamos por encima es la politica del harness: instalar skills es una
// accion `ask` (igual que `install_skill`) y el comando corre en la carpeta de la
// sesion, no donde este parado el server.

import { spawnSync } from 'node:child_process';

const PAQUETE = 'autoskills';

/**
 * Arma la corrida de `npx autoskills`. Sin `yes` va con `--dry-run`: primero se
 * muestra que instalaria, que es el default seguro.
 */
export function buildAutoskillArgs({ dryRun = true, yes = false } = {}) {
  const args = ['-y', PAQUETE];
  if (dryRun && !yes) args.push('--dry-run');
  else if (yes) args.push('--yes');
  return args;
}

/**
 * Corre autoskills en `cwd` y devuelve su salida. `npx` en Windows necesita shell
 * (es un .cmd); los args son fijos y no llevan nada del usuario, asi que no hay
 * riesgo de inyeccion.
 */
export function runAutoskill({ cwd, dryRun = true, yes = false, timeoutMs = 180000 } = {}) {
  const args = buildAutoskillArgs({ dryRun, yes });
  const isWin = process.platform === 'win32';
  const cmd = isWin ? 'npx.cmd' : 'npx';
  const result = spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    shell: isWin,
    timeout: timeoutMs,
    env: { ...process.env, NO_COLOR: '1' },
  });
  const salida = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
  if (result.error) return { ok: false, error: result.error.message, salida, args };
  if (result.status !== 0) {
    return { ok: false, error: `autoskills salió con código ${result.status}`, salida, args };
  }
  return { ok: true, salida, args };
}

/**
 * Resume la salida para mostrarla en el chat: no hace falta el volcado entero,
 * pero tampoco hay que tragársela (si falla, es lo único que explica por qué).
 */
export function summarizeOutput(salida, max = 1600) {
  const texto = String(salida ?? '').trim();
  if (!texto) return '(autoskills no devolvió salida)';
  if (texto.length <= max) return texto;
  return `${texto.slice(0, max)}\n… (salida recortada)`;
}
