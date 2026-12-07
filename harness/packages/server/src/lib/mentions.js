// Menciones `@subagente` en el mensaje del usuario.
//
// El agente principal ya puede delegar con la tool `task`, pero lo decide el
// modelo. Una mencion explicita lo saca de la ecuacion: el usuario nombra al
// subagente y se le delega el turno.
//
// Dos reglas que importan:
//  - Se usa el **id** del subagente (`@luke`), no su `name` de frontmatter, que
//    puede tener espacios.
//  - Sin coincidencia el texto queda intacto: alguien puede escribir "@todos" y no
//    queremos romper el mensaje ni inventar un subagente.

const MENCION = /(^|\s)@([a-zA-Z0-9][a-zA-Z0-9_-]{0,39})\b/g;

/**
 * Parte el texto en la mencion y el resto.
 *
 * @param {string} texto - mensaje tal cual lo escribio el usuario
 * @param {(id:string) => boolean} existe - si el id es un subagente habilitado
 * @returns {{agent:string, prompt:string, texto:string}|null} null si no hay mencion valida
 */
export function parseMention(texto, existe) {
  const original = String(texto ?? '');
  if (!original.includes('@')) return null;

  let encontrado = null;
  let limpio = original;
  for (const match of original.matchAll(MENCION)) {
    const id = match[2].toLowerCase();
    if (!existe?.(id)) continue;
    encontrado = encontrado ?? id;
    // Se quita solo esta mencion; el resto del mensaje es el pedido.
    limpio = limpio.replace(match[0], match[1] ?? '');
  }
  if (!encontrado) return null;

  return { agent: encontrado, prompt: limpio.replace(/\s+/g, ' ').trim(), texto: original };
}

/**
 * Igual que `parseMention`, pero distingue "no hay mencion" de "mencion a un id
 * que no existe": en el segundo caso el usuario espera que ese subagente corra y
 * tomarlo en silencio como texto comun seria peor que avisarle.
 *
 * @returns {{agent:string,prompt:string,texto:string}|null|{desconocido:string}}
 */
export function resolveMention(texto, existe) {
  const original = String(texto ?? '');
  const valido = parseMention(original, existe);
  if (valido) return valido;
  const primera = MENCION.exec(original);
  MENCION.lastIndex = 0;
  if (!primera) return null;
  return { desconocido: primera[2] };
}

/**
 * Instruccion para el turno: el agente principal **tiene** que delegar en ese
 * subagente, con el pedido del usuario como prompt. Se le pide la tool `task` por
 * nombre porque es la unica via (el subagente no se puede correr en el mismo hilo
 * sin perder su modo y sus tools).
 */
export function mentionDirective(agent, prompt) {
  const pedido = String(prompt ?? '').trim() || '(sin pedido: pedile al subagente que revise el estado actual)';
  return (
    `El usuario te pidio explicitamente usar el subagente "${agent}". ` +
    `Delegá este turno con la herramienta task usando agent: "${agent}" y este prompt: ${pedido}\n` +
    'No lo hagas vos mismo: el subagente tiene su propio modo, sus herramientas y sus instrucciones. ' +
    'Cuando devuelva su resumen, contestá con eso.'
  );
}
