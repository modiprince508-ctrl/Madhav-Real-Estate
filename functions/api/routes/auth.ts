import { z } from 'zod';
import {
  generateOpaqueToken,
  hashPassword,
  hashToken,
  signAccessToken,
  verifyPassword,
} from '../lib/crypto';
import { getSql, jsonResponse, withTransaction, type FunctionsEnv } from '../lib/db';
import { enforceRateLimit } from '../lib/rateLimit';
import {
  getClientIp,
  parseCookie,
  requireAdmin,
  verifyOrigin,
} from '../lib/security';

const REFRESH_COOKIE_NAME = 'mre_refresh';
const REFRESH_TTL_SECONDS = 7 * 24 * 60 * 60;

const loginBodySchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(128),
});

const setupPasswordBodySchema = z.object({
  token: z.string().min(32).max(128),
  newPassword: z.string().min(12, 'Password must be at least 12 characters').max(128),
});

function buildRefreshCookie(value: string, maxAge: number, isSecure: boolean): string {
  const parts = [
    `${REFRESH_COOKIE_NAME}=${value}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/api/v1/auth',
    `Max-Age=${maxAge}`,
  ];
  if (isSecure) parts.push('Secure');
  return parts.join('; ');
}

function isSecureRequest(request: Request, env: FunctionsEnv): boolean {
  if (env.NODE_ENV === 'production') return true;
  return new URL(request.url).protocol === 'https:';
}

export async function handleAuthLogin(
  request: Request,
  env: FunctionsEnv
): Promise<Response> {
  const originErr = verifyOrigin(request, env);
  if (originErr) return originErr;

  if (!env.JWT_ACCESS_SECRET) {
    return jsonResponse({ error: 'Server auth configuration missing' }, 500);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400);
  }

  const parsed = loginBodySchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: 'Invalid credentials payload' }, 400);
  }

  const email = parsed.data.email.trim().toLowerCase();
  const rateLimited = await enforceRateLimit({
    request,
    env,
    scope: 'auth_login',
    max: 5,
    windowSeconds: 900,
    subject: email,
  });
  if (rateLimited) return rateLimited;

  const sql = getSql(env);
  const admins = await sql`
    SELECT id, email, name, role, is_active, password_hash
    FROM admin_users
    WHERE email = ${email}
    LIMIT 1
  `;
  const admin = admins[0];

  if (!admin || !admin.is_active || !admin.password_hash) {
    return jsonResponse({ error: 'Invalid email or password' }, 401);
  }

  const valid = await verifyPassword(String(admin.password_hash), parsed.data.password);
  if (!valid) {
    return jsonResponse({ error: 'Invalid email or password' }, 401);
  }

  const refreshToken = generateOpaqueToken();
  const tokenHash = await hashToken(refreshToken);
  const expiresAt = new Date(Date.now() + REFRESH_TTL_SECONDS * 1000).toISOString();
  const ip = getClientIp(request);
  const ua = request.headers.get('user-agent') ?? null;

  await withTransaction(env, async (query) => {
    await query(
      `INSERT INTO admin_sessions (admin_id, token_hash, expires_at, ip_address, user_agent)
       VALUES ($1, $2, $3, $4, $5)`,
      [admin.id, tokenHash, expiresAt, ip, ua]
    );
    await query(
      `UPDATE admin_users SET last_login_at = now(), updated_at = now() WHERE id = $1`,
      [admin.id]
    );
  });

  const accessToken = await signAccessToken(
    { sub: String(admin.id), email: String(admin.email), role: String(admin.role) },
    env.JWT_ACCESS_SECRET
  );

  return jsonResponse(
    {
      accessToken,
      user: {
        id: String(admin.id),
        email: String(admin.email),
        name: admin.name ? String(admin.name) : null,
        role: String(admin.role),
      },
    },
    200,
    {
      'set-cookie': buildRefreshCookie(
        refreshToken,
        REFRESH_TTL_SECONDS,
        isSecureRequest(request, env)
      ),
    }
  );
}

export async function handleAuthRefresh(
  request: Request,
  env: FunctionsEnv
): Promise<Response> {
  const originErr = verifyOrigin(request, env);
  if (originErr) return originErr;

  if (!env.JWT_ACCESS_SECRET) {
    return jsonResponse({ error: 'Server auth configuration missing' }, 500);
  }

  const rawRefresh = parseCookie(request, REFRESH_COOKIE_NAME);
  if (!rawRefresh) {
    return jsonResponse({ error: 'Missing refresh token' }, 401);
  }

  const tokenHash = await hashToken(rawRefresh);
  const nextRefreshToken = generateOpaqueToken();
  const nextTokenHash = await hashToken(nextRefreshToken);
  const nextExpiresAt = new Date(Date.now() + REFRESH_TTL_SECONDS * 1000).toISOString();
  const ip = getClientIp(request);
  const ua = request.headers.get('user-agent') ?? null;

  const outcome = await withTransaction(env, async (query) => {
    const found = await query(
      `SELECT s.id, s.admin_id, s.expires_at, s.revoked_at,
              u.email, u.name, u.role, u.is_active
       FROM admin_sessions s
       JOIN admin_users u ON u.id = s.admin_id
       WHERE s.token_hash = $1
       LIMIT 1`,
      [tokenHash]
    );

    const session = found.rows[0];
    if (!session) {
      return { status: 'invalid' as const };
    }

    if (session.revoked_at !== null) {
      await query(
        `UPDATE admin_sessions SET revoked_at = now() WHERE admin_id = $1 AND revoked_at IS NULL`,
        [session.admin_id]
      );
      return { status: 'revoked' as const };
    }

    if (new Date(String(session.expires_at)) <= new Date() || !session.is_active) {
      await query(
        `UPDATE admin_sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL`,
        [session.id]
      );
      return { status: 'expired' as const };
    }

    const swapped = await query(
      `UPDATE admin_sessions SET revoked_at = now()
       WHERE id = $1 AND revoked_at IS NULL
       RETURNING id`,
      [session.id]
    );

    if (swapped.rowCount !== 1) {
      await query(
        `UPDATE admin_sessions SET revoked_at = now() WHERE admin_id = $1 AND revoked_at IS NULL`,
        [session.admin_id]
      );
      return { status: 'revoked' as const };
    }

    await query(
      `INSERT INTO admin_sessions (admin_id, token_hash, expires_at, ip_address, user_agent)
       VALUES ($1, $2, $3, $4, $5)`,
      [session.admin_id, nextTokenHash, nextExpiresAt, ip, ua]
    );

    return {
      status: 'ok' as const,
      admin: {
        id: String(session.admin_id),
        email: String(session.email),
        name: session.name ? String(session.name) : null,
        role: String(session.role),
      },
    };
  });

  const isSecure = isSecureRequest(request, env);

  if (outcome.status !== 'ok') {
    return jsonResponse(
      {
        error:
          outcome.status === 'revoked'
            ? 'Session revoked'
            : outcome.status === 'expired'
              ? 'Session expired'
              : 'Invalid refresh token',
      },
      401,
      { 'set-cookie': buildRefreshCookie('', 0, isSecure) }
    );
  }

  const accessToken = await signAccessToken(
    {
      sub: outcome.admin.id,
      email: outcome.admin.email,
      role: outcome.admin.role,
    },
    env.JWT_ACCESS_SECRET
  );

  return jsonResponse(
    {
      accessToken,
      user: outcome.admin,
    },
    200,
    { 'set-cookie': buildRefreshCookie(nextRefreshToken, REFRESH_TTL_SECONDS, isSecure) }
  );
}

export async function handleAuthSetupPassword(
  request: Request,
  env: FunctionsEnv
): Promise<Response> {
  const originErr = verifyOrigin(request, env);
  if (originErr) return originErr;

  const rateLimited = await enforceRateLimit({
    request,
    env,
    scope: 'auth_setup',
    max: 5,
    windowSeconds: 900,
  });
  if (rateLimited) return rateLimited;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400);
  }

  const parsed = setupPasswordBodySchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse(
      {
        error: 'Invalid setup payload',
        details: parsed.error.flatten().fieldErrors,
      },
      400
    );
  }

  const tokenHash = await hashToken(parsed.data.token);
  const newHash = await hashPassword(parsed.data.newPassword);

  const completed = await withTransaction(env, async (query) => {
    const found = await query(
      `SELECT t.id, t.admin_id, t.expires_at, t.used_at, u.is_active
       FROM admin_setup_tokens t
       JOIN admin_users u ON u.id = t.admin_id
       WHERE t.token_hash = $1
       LIMIT 1`,
      [tokenHash]
    );
    const rec = found.rows[0];
    if (
      !rec ||
      rec.used_at !== null ||
      new Date(String(rec.expires_at)) <= new Date() ||
      !rec.is_active
    ) {
      return false;
    }

    const consumed = await query(
      `UPDATE admin_setup_tokens SET used_at = now()
       WHERE id = $1 AND used_at IS NULL
       RETURNING id`,
      [rec.id]
    );
    if (consumed.rowCount !== 1) return false;

    await query(
      `UPDATE admin_users SET password_hash = $1, updated_at = now() WHERE id = $2`,
      [newHash, rec.admin_id]
    );
    await query(
      `UPDATE admin_sessions SET revoked_at = now() WHERE admin_id = $1 AND revoked_at IS NULL`,
      [rec.admin_id]
    );
    return true;
  });

  if (!completed) {
    return jsonResponse({ error: 'Invalid or expired setup token' }, 400);
  }

  return jsonResponse({ ok: true }, 200);
}

export async function handleAuthLogout(
  request: Request,
  env: FunctionsEnv
): Promise<Response> {
  const originErr = verifyOrigin(request, env);
  if (originErr) return originErr;

  const rawRefresh = parseCookie(request, REFRESH_COOKIE_NAME);
  if (rawRefresh) {
    const tokenHash = await hashToken(rawRefresh);
    const sql = getSql(env);
    await sql`
      UPDATE admin_sessions
      SET revoked_at = now()
      WHERE token_hash = ${tokenHash} AND revoked_at IS NULL
    `;
  }

  return jsonResponse({ ok: true }, 200, {
    'set-cookie': buildRefreshCookie('', 0, isSecureRequest(request, env)),
  });
}

export async function handleAuthMe(
  request: Request,
  env: FunctionsEnv
): Promise<Response> {
  const auth = await requireAdmin(request, env);
  if ('errorResponse' in auth) return auth.errorResponse;
  return jsonResponse({ user: auth.admin }, 200);
}
