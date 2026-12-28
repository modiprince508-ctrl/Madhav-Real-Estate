import { describe, it, expect, beforeEach } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import type { AppEnv } from '../src/config/env.js';
import { hashPassword } from '../src/lib/password.js';
import { generateOpaqueToken, hashToken } from '../src/lib/tokens.js';

const TEST_ENV: AppEnv = {
  NODE_ENV: 'test',
  PORT: 3001,
  DATABASE_URL: 'postgresql://localhost:5432/test',
  DIRECT_URL: 'postgresql://localhost:5432/test',
  JWT_ACCESS_SECRET: 'test-jwt-secret-at-least-32-characters-long',
  PROXY_SHARED_SECRET: 'test-proxy-secret-at-least-32-characters-long',
  ALLOWED_ORIGINS: ['https://madhav-real-estate.pages.dev', 'http://localhost:5173'],
};

const VALID_ORIGIN = 'https://madhav-real-estate.pages.dev';

function createMockPrisma() {
  const adminId = '11111111-1111-1111-1111-111111111111';
  const state = {
    dbHealthy: true,
    admins: [
      {
        id: adminId,
        email: 'jayeshbhai@madhav.test',
        name: 'Jayeshbhai',
        passwordHash: null as string | null,
        role: 'ADMIN',
        isActive: true,
        lastLoginAt: null as Date | null,
      },
    ],
    sessions: [] as Array<{
      id: string;
      adminId: string;
      tokenHash: string;
      expiresAt: Date;
      revokedAt: Date | null;
      ipAddress: string | null;
      userAgent: string | null;
    }>,
    setupTokens: [] as Array<{
      id: string;
      adminId: string;
      tokenHash: string;
      expiresAt: Date;
      usedAt: Date | null;
    }>,
  };

  const txClient = {
    adminUser: {
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const admin = state.admins.find((a) => a.id === where.id);
        if (!admin) throw new Error('Not found');
        Object.assign(admin, data);
        return admin;
      },
    },
    adminSession: {
      create: async ({ data }: { data: (typeof state.sessions)[number] }) => {
        const record = {
          ...data,
          id: `sess-${state.sessions.length + 1}`,
          revokedAt: null,
        };
        state.sessions.push(record);
        return record;
      },
      findUnique: async ({ where }: { where: { tokenHash: string } }) => {
        const sess = state.sessions.find((s) => s.tokenHash === where.tokenHash);
        if (!sess) return null;
        const admin = state.admins.find((a) => a.id === sess.adminId)!;
        return { ...sess, admin };
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { id?: string; adminId?: string; tokenHash?: string; revokedAt?: null };
        data: { revokedAt: Date };
      }) => {
        let count = 0;
        for (const s of state.sessions) {
          const matchesId = !where.id || s.id === where.id;
          const matchesAdmin = !where.adminId || s.adminId === where.adminId;
          const matchesToken = !where.tokenHash || s.tokenHash === where.tokenHash;
          const matchesRevoked = where.revokedAt === undefined || s.revokedAt === where.revokedAt;
          if (matchesId && matchesAdmin && matchesToken && matchesRevoked) {
            s.revokedAt = data.revokedAt;
            count++;
          }
        }
        return { count };
      },
    },
    adminSetupToken: {
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: string; usedAt: null };
        data: { usedAt: Date };
      }) => {
        let count = 0;
        for (const t of state.setupTokens) {
          if (t.id === where.id && t.usedAt === where.usedAt) {
            t.usedAt = data.usedAt;
            count++;
          }
        }
        return { count };
      },
    },
  };

  // Serialize interactive transactions like PostgreSQL row locks in unit tests
  let txQueue = Promise.resolve();

  const prisma = {
    $queryRaw: async () => {
      if (!state.dbHealthy) throw new Error('Connection refused: secret-host');
      return [{ '?column?': 1 }];
    },
    $transaction: async <T>(fnOrOps: ((tx: typeof txClient) => Promise<T>) | Array<Promise<unknown>>) => {
      if (typeof fnOrOps === 'function') {
        const run = txQueue.then(() => fnOrOps(txClient));
        txQueue = run.then(
          () => undefined,
          () => undefined
        );
        return run;
      }
      return Promise.all(fnOrOps);
    },
    adminUser: {
      findUnique: async ({ where }: { where: { id?: string; email?: string } }) => {
        return (
          state.admins.find(
            (a) => (where.id && a.id === where.id) || (where.email && a.email === where.email)
          ) ?? null
        );
      },
      update: txClient.adminUser.update,
    },
    adminSession: txClient.adminSession,
    adminSetupToken: {
      findUnique: async ({ where }: { where: { tokenHash: string } }) => {
        const rec = state.setupTokens.find((t) => t.tokenHash === where.tokenHash);
        if (!rec) return null;
        const admin = state.admins.find((a) => a.id === rec.adminId)!;
        return { ...rec, admin };
      },
    },
  };

  return { prisma: prisma as unknown as PrismaClient, state, adminId };
}

function extractRefreshCookie(setCookieHeader: string | string[] | undefined): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const match = list.find((c) => c.startsWith('mre_refresh='));
  if (!match) throw new Error('mre_refresh cookie not set');
  return match.split(';')[0].split('=')[1];
}

describe('Authentication & Security Flows', () => {
  let mock: ReturnType<typeof createMockPrisma>;

  beforeEach(() => {
    mock = createMockPrisma();
  });

  it('health endpoint returns 200 when DB connected and 503 without leaking error details when DB fails', async () => {
    const app = await buildApp({ env: TEST_ENV, prisma: mock.prisma });

    const okRes = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json().db).toBe('connected');

    mock.state.dbHealthy = false;
    const failRes = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(failRes.statusCode).toBe(503);
    expect(failRes.body).not.toContain('secret-host');
    await app.close();
  });

  it('rejects disallowed or missing Origin on /login and /setup-password', async () => {
    const app = await buildApp({ env: TEST_ENV, prisma: mock.prisma });

    const loginNoOrigin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { 'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET },
      payload: { email: 'jayeshbhai@madhav.test', password: 'StrongAdminPassword!2026' },
    });
    expect(loginNoOrigin.statusCode).toBe(403);

    const setupBadOrigin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/setup-password',
      headers: {
        'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET,
        origin: 'https://evil.example.com',
      },
      payload: { token: 'a'.repeat(64), newPassword: 'StrongAdminPassword!2026' },
    });
    expect(setupBadOrigin.statusCode).toBe(403);
    await app.close();
  });

  it('supports one-time password setup and rejects token reuse', async () => {
    const app = await buildApp({ env: TEST_ENV, prisma: mock.prisma });
    const rawSetupToken = generateOpaqueToken();
    mock.state.setupTokens.push({
      id: 'setup-1',
      adminId: mock.adminId,
      tokenHash: hashToken(rawSetupToken),
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      usedAt: null,
    });

    const weakRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/setup-password',
      headers: {
        'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET,
        origin: VALID_ORIGIN,
      },
      payload: { token: rawSetupToken, newPassword: 'short' },
    });
    expect(weakRes.statusCode).toBe(400);

    const okRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/setup-password',
      headers: {
        'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET,
        origin: VALID_ORIGIN,
      },
      payload: { token: rawSetupToken, newPassword: 'StrongAdminPassword!2026' },
    });
    expect(okRes.statusCode).toBe(200);
    expect(mock.state.admins[0].passwordHash).toBeTruthy();

    const reuseRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/setup-password',
      headers: {
        'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET,
        origin: VALID_ORIGIN,
      },
      payload: { token: rawSetupToken, newPassword: 'AnotherPassword!2026' },
    });
    expect(reuseRes.statusCode).toBe(400);
    await app.close();
  });

  it('handles concurrent refresh requests atomically without minting duplicate sessions', async () => {
    mock.state.admins[0].passwordHash = await hashPassword('StrongAdminPassword!2026');
    const app = await buildApp({ env: TEST_ENV, prisma: mock.prisma });

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: {
        'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET,
        origin: VALID_ORIGIN,
      },
      payload: { email: 'jayeshbhai@madhav.test', password: 'StrongAdminPassword!2026' },
    });
    const refreshCookie = extractRefreshCookie(loginRes.headers['set-cookie']);

    const [r1, r2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        headers: {
          'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET,
          origin: VALID_ORIGIN,
          cookie: `mre_refresh=${refreshCookie}`,
        },
      }),
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        headers: {
          'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET,
          origin: VALID_ORIGIN,
          cookie: `mre_refresh=${refreshCookie}`,
        },
      }),
    ]);

    const statuses = [r1.statusCode, r2.statusCode].sort();
    expect(statuses).toEqual([200, 401]);
    await app.close();
  });

  it('logs in, accesses /me, rotates refresh token, detects reuse, and revokes on logout', async () => {
    mock.state.admins[0].passwordHash = await hashPassword('StrongAdminPassword!2026');
    const app = await buildApp({ env: TEST_ENV, prisma: mock.prisma });

    const badLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: {
        'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET,
        origin: VALID_ORIGIN,
      },
      payload: { email: 'jayeshbhai@madhav.test', password: 'wrong-password' },
    });
    expect(badLogin.statusCode).toBe(401);

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: {
        'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET,
        origin: VALID_ORIGIN,
      },
      payload: { email: 'jayeshbhai@madhav.test', password: 'StrongAdminPassword!2026' },
    });
    expect(loginRes.statusCode).toBe(200);
    const { accessToken } = loginRes.json();
    const firstRefresh = extractRefreshCookie(loginRes.headers['set-cookie']);
    expect(loginRes.headers['set-cookie']).toContain('HttpOnly');
    expect(loginRes.headers['set-cookie']).toContain('SameSite=Lax');

    const meRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: {
        'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET,
        authorization: `Bearer ${accessToken}`,
      },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json().user.email).toBe('jayeshbhai@madhav.test');

    const badOriginRefresh = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: {
        'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET,
        origin: 'https://evil.example.com',
        cookie: `mre_refresh=${firstRefresh}`,
      },
    });
    expect(badOriginRefresh.statusCode).toBe(403);

    const refreshRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: {
        'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET,
        origin: VALID_ORIGIN,
        cookie: `mre_refresh=${firstRefresh}`,
      },
    });
    expect(refreshRes.statusCode).toBe(200);
    const secondRefresh = extractRefreshCookie(refreshRes.headers['set-cookie']);
    expect(secondRefresh).not.toBe(firstRefresh);

    const replayRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: {
        'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET,
        origin: VALID_ORIGIN,
        cookie: `mre_refresh=${firstRefresh}`,
      },
    });
    expect(replayRes.statusCode).toBe(401);
    expect(mock.state.sessions.every((s) => s.revokedAt !== null)).toBe(true);

    const logoutRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: {
        'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET,
        origin: VALID_ORIGIN,
        cookie: `mre_refresh=${secondRefresh}`,
      },
    });
    expect(logoutRes.statusCode).toBe(200);
    expect(logoutRes.headers['set-cookie']).toContain('SameSite=Lax');
    await app.close();
  });

  it('rate-limits brute-force login attempts per verified x-client-ip', async () => {
    mock.state.admins[0].passwordHash = await hashPassword('StrongAdminPassword!2026');
    const app = await buildApp({ env: TEST_ENV, prisma: mock.prisma });

    for (let i = 0; i < 5; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: {
          'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET,
          origin: VALID_ORIGIN,
          'x-client-ip': '203.0.113.99',
        },
        payload: { email: 'jayeshbhai@madhav.test', password: 'wrong' },
      });
      expect(res.statusCode).toBe(401);
    }

    const blocked = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: {
        'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET,
        origin: VALID_ORIGIN,
        'x-client-ip': '203.0.113.99',
      },
      payload: { email: 'jayeshbhai@madhav.test', password: 'wrong' },
    });
    expect(blocked.statusCode).toBe(429);
    await app.close();
  });
});
