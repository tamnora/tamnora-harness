// Alcance estricto: cuando esta activo, el system prompt pide hacer exactamente
// lo solicitado, sin mejoras, refactors ni cambios fuera del pedido.

export const STRICT_SCOPE_PROMPT = [
  'Modo estricto (solo lo pedido): hacé EXACTAMENTE lo que se te pide, nada más.',
  '- No agregues mejoras, refactors, archivos, dependencias ni cambios que no se hayan pedido explícitamente.',
  '- No amplíes el alcance: si el pedido menciona un archivo o una función, limitate a eso.',
  '- Si para cumplir el pedido hiciera falta algo extra, preguntá antes de hacerlo.',
  '- Preferí el cambio mínimo que resuelve el pedido y no toques código no relacionado.',
].join('\n');

/** Bloque de prompt del alcance estricto, o cadena vacía si está desactivado. */
export function scopeDirective(enabled) {
  return enabled ? STRICT_SCOPE_PROMPT : '';
}
