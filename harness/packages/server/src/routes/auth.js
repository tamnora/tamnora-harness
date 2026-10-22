import { verifyPassword } from '../lib/core.js';
import { readJson, sendJson, sendError } from '../lib/http.js';
import {
  startSession,
  endSession,
  readSession,
  loginLockRemaining,
  loginRecordFailure,
  loginClear,
} from '../auth.js';

export function registerAuth(route, ctx) {
  route('GET', '/api/auth/me', ({ req, res }) => {
    const enabled = ctx.authEnabled;
    const session = enabled ? readSession(ctx.app, req) : null;
    sendJson(res, 200, {
      enabled,
      authenticated: enabled ? Boolean(session) : true,
      user: enabled && session ? { name: ctx.app.user.name } : null,
      csrf: session?.c || '',
    });
  });

  route('POST', '/api/auth/login', async ({ req, res }) => {
    if (!ctx.authEnabled) {
      sendJson(res, 200, { ok: true, enabled: false });
      return;
    }
    const body = await readJson(req);
    const name = String(body.username ?? body.name ?? '').trim();
    const password = String(body.password ?? '');
    const user = ctx.app.user;

    const left = loginLockRemaining(req);
    if (left > 0) {
      sendError(res, 429, `Demasiados intentos. Espera ${left}s.`);
      return;
    }

    // Ambas verificaciones corren SIEMPRE: con `name === ... && verify(...)`
    // el cortocircuito delataba por timing si el usuario existia.
    const nameOk = name.toLowerCase() === String(user.name).toLowerCase();
    const passOk = verifyPassword(password, user.password);
    const ok = nameOk && passOk;
    if (!ok) {
      loginRecordFailure(req);
      sendError(res, 401, 'Usuario o contrasena incorrectos');
      return;
    }

    loginClear(req);
    const csrf = startSession(ctx.app, req, res);
    sendJson(res, 200, { ok: true, enabled: true, user: { name: user.name }, csrf });
  });

  route('POST', '/api/auth/logout', ({ req, res }) => {
    endSession(req, res);
    sendJson(res, 200, { ok: true });
  });
}
