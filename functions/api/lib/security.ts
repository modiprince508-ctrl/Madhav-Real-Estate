import { verifyAccessToken } from './crypto';
import { getSql, jsonResponse, type FunctionsEnv } from './db';

const DEFAULT_ORIGINS = [
  'https://madhav-real-estate.pages.dev',
  'http://localhost:5173',
];

const PAGES_PREVIEW_ORIGIN_RE = /^https:\/\/[a-z0-9-]+\.madhav-real-estate\.pages\.dev$/;

export function isAllowedOrigin(origin: string | null, env: FunctionsEnv): boolean {
  if (!origin) return false;
  const configured = env.ALLOWED_ORIGINS
    ? env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
    : DEFAULT_ORIGINS;

  if (configured.includes(origin)) return true;
  if (env.ALLOW_PAGES_PREVIEW === 'true' && PAGES_PREVIEW_ORIGIN_RE.test(origin)) {
    return true;
  }
  return false;
}

export function verifyOrigin(request: Request, env: FunctionsEnv): Response | null {
  const origin = request.headers.get('origin');
  if (!isAllowedOrigin(origin, env)) {
    return jsonResponse({ error: 'Forbidden: invalid origin' }, 403);
  }
  return null;
}

export interface AuthenticatedAdmin {
  id: string;
  email: string;
  name: string | null;
  role: string;
}

export async function requireAdmin(
  request: Request,
  env: FunctionsEnv
): Promise<{ admin: AuthenticatedAdmin } | { errorResponse: Response }> {
  const authHeader = request.headers.get('authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { errorResponse: jsonResponse({ error: 'Unauthorized' }, 401) };
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token || !env.JWT_ACCESS_SECRET) {
    return { errorResponse: jsonResponse({ error: 'Unauthorized' }, 401) };
  }

  try {
    const claims = await verifyAccessToken(token, env.JWT_ACCESS_SECRET);
    const sql = getSql(env);
    const rows = await sql`
      SELECT id, email, name, role, is_active
      FROM admin_users
      WHERE id = ${claims.sub}
      LIMIT 1
    `;
    const admin = rows[0];
    if (!admin || !admin.is_active || admin.role !== 'ADMIN') {
      return { errorResponse: jsonResponse({ error: 'Forbidden' }, 403) };
    }

    return {
      admin: {
        id: String(admin.id),
        email: String(admin.email),
        name: admin.name ? String(admin.name) : null,
        role: String(admin.role),
      },
    };
  } catch {
    return { errorResponse: jsonResponse({ error: 'Unauthorized' }, 401) };
  }
}

export function parseCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) {
      return rest.join('=') || null;
    }
  }
  return null;
}

export function getClientIp(request: Request): string {
  return (
    request.headers.get('cf-connecting-ip')?.trim() ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  );
}
