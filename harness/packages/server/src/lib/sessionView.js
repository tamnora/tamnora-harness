/**
 * Vista publica de una sesion, compartida por `/api/sessions` y `/api/state`.
 *
 * Vive aparte para que las dos rutas no diverjan: el cliente reconcilia contra
 * `/api/state` y dibuja el sidebar con esa misma forma, asi que un campo nuevo
 * tiene que salir de un solo lugar.
 */
export function sessionView(session) {
  return {
    id: session.id,
    title: session.title,
    provider: session.provider,
    model: session.model,
    mode: session.meta?.mode ?? null,
    effort: session.meta?.effort ?? null,
    objective: session.meta?.objective ?? null,
    cwd: session.cwd,
    hasSummary: Boolean(session.meta?.summary),
    createdAt: session.created_at,
    updatedAt: session.updated_at,
  };
}

/** La sesion + su estado de vida, tal como la ve el cliente. */
export function sessionState(session, ctx, awaiting = 0) {
  return {
    ...sessionView(session),
    running: ctx.runs?.isActive(session.id) ?? false,
    awaiting,
  };
}

/**
 * Cuenta los permisos pendientes por sesion.
 *
 * "Trabajando" y "esperandote a vos" son cosas distintas: un run que avanza solo
 * no necesita tu atencion, un permiso si.
 */
export function awaitingBySession(pending) {
  const counts = new Map();
  for (const ask of pending) {
    counts.set(ask.sessionId, (counts.get(ask.sessionId) ?? 0) + 1);
  }
  return counts;
}