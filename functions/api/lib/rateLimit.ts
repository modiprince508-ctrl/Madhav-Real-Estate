import { hashToken } from './crypto';
import { getSql, jsonResponse, type FunctionsEnv } from './db';
import { getClientIp } from './security';

export async function enforceRateLimit(params: {
  request: Request;
  env: FunctionsEnv;
  scope: string;
  max: number;
  windowSeconds: number;
  subject?: string;
}): Promise<Response | null> {
  const { request, env, scope, max, windowSeconds, subject } = params;
  const ipHash = await hashToken(getClientIp(request));
  const key = subject ? `${scope}:${ipHash}:${subject}` : `${scope}:${ipHash}`;

  const sql = getSql(env);
  const rows = await sql`
    INSERT INTO auth_rate_limits (key, count, window_start)
    VALUES (${key}, 1, now())
    ON CONFLICT (key) DO UPDATE SET
      count = CASE
        WHEN auth_rate_limits.window_start < now() - make_interval(secs => ${windowSeconds})
        THEN 1
        ELSE auth_rate_limits.count + 1
      END,
      window_start = CASE
        WHEN auth_rate_limits.window_start < now() - make_interval(secs => ${windowSeconds})
        THEN now()
        ELSE auth_rate_limits.window_start
      END
    RETURNING count
  `;

  const count = Number(rows[0]?.count ?? 1);
  if (count > max) {
    return jsonResponse(
      { error: 'Too many requests. Please try again later.' },
      429,
      { 'retry-after': String(windowSeconds) }
    );
  }
  return null;
}
