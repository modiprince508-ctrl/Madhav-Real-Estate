import { describe, it, expect, vi, afterEach } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import type { AppEnv } from '../src/config/env.js';
import { onRequest } from '../../functions/api/[[path]].js';

const TEST_ENV: AppEnv = {
  NODE_ENV: 'test',
  PORT: 3001,
  DATABASE_URL: 'postgresql://localhost:5432/test',
  DIRECT_URL: 'postgresql://localhost:5432/test',
  JWT_ACCESS_SECRET: 'test-jwt-secret-at-least-32-characters-long',
  PROXY_SHARED_SECRET: 'test-proxy-secret-at-least-32-characters-long',
  ALLOWED_ORIGINS: ['https://madhav-real-estate.pages.dev'],
};

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('Proxy Security & Cloudflare Pages Function', () => {
  it('rejects direct Railway requests missing or having invalid X-Proxy-Secret', async () => {
    const mockPrisma = { $queryRaw: async () => [1] } as unknown as PrismaClient;
    const app = await buildApp({ env: TEST_ENV, prisma: mockPrisma });

    const noSecret = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin: 'https://madhav-real-estate.pages.dev' },
      payload: { email: 'a@b.com', password: 'pass' },
    });
    expect(noSecret.statusCode).toBe(403);

    const wrongSecret = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: {
        origin: 'https://madhav-real-estate.pages.dev',
        'x-proxy-secret': 'wrong-secret',
      },
      payload: { email: 'a@b.com', password: 'pass' },
    });
    expect(wrongSecret.statusCode).toBe(403);

    const health = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(health.statusCode).toBe(200);

    await app.close();
  });

  it('rejects path traversal and non-/api paths in Pages Function', async () => {
    const traversal = await onRequest({
      request: new Request('https://madhav-real-estate.pages.dev/api/v1/..%2Fadmin'),
      env: {
        RAILWAY_API_URL: 'https://api.up.railway.app',
        PROXY_SHARED_SECRET: TEST_ENV.PROXY_SHARED_SECRET,
      },
    } as Parameters<typeof onRequest>[0]);
    expect(traversal.status).toBe(404);

    const doubleSlash = await onRequest({
      request: new Request('https://madhav-real-estate.pages.dev/api//v1/health'),
      env: {
        RAILWAY_API_URL: 'https://api.up.railway.app',
        PROXY_SHARED_SECRET: TEST_ENV.PROXY_SHARED_SECRET,
      },
    } as Parameters<typeof onRequest>[0]);
    expect(doubleSlash.status).toBe(404);
  });

  it('Pages Function forwards allowed headers, CF-Connecting-IP -> x-client-ip, X-Proxy-Secret, and preserves Set-Cookie', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedInit = init;
      const headers = new Headers({ 'content-type': 'application/json' });
      headers.append('set-cookie', 'mre_refresh=abc; HttpOnly; SameSite=Lax; Path=/api/v1/auth');
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
    }) as unknown as typeof fetch;

    const request = new Request('https://madhav-real-estate.pages.dev/api/v1/auth/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer token123',
        cookie: 'mre_refresh=old',
        origin: 'https://madhav-real-estate.pages.dev',
        'cf-connecting-ip': '198.51.100.42',
        'x-forwarded-for': '10.0.0.1',
        'x-proxy-secret': 'spoofed-by-client',
      },
      body: JSON.stringify({ email: 'a@b.com', password: 'pass' }),
    });

    const response = await onRequest({
      request,
      env: {
        RAILWAY_API_URL: 'https://api.up.railway.app/',
        PROXY_SHARED_SECRET: TEST_ENV.PROXY_SHARED_SECRET,
      },
    } as Parameters<typeof onRequest>[0]);

    expect(response.status).toBe(200);
    expect(capturedUrl).toBe('https://api.up.railway.app/api/v1/auth/login');

    const sentHeaders = new Headers(capturedInit?.headers);
    expect(sentHeaders.get('x-proxy-secret')).toBe(TEST_ENV.PROXY_SHARED_SECRET);
    expect(sentHeaders.get('x-client-ip')).toBe('198.51.100.42');
    expect(sentHeaders.get('x-forwarded-for')).toBe('198.51.100.42');
    expect(sentHeaders.get('authorization')).toBe('Bearer token123');
    expect(sentHeaders.get('cookie')).toBe('mre_refresh=old');
    expect(response.headers.get('set-cookie')).toContain('mre_refresh=abc');
  });
});
