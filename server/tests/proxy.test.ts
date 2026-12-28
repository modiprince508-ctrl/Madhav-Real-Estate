import { describe, it, expect } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import type { AppEnv } from '../src/config/env.js';

const TEST_ENV: AppEnv = {
  NODE_ENV: 'test',
  PORT: 3001,
  DATABASE_URL: 'postgresql://localhost:5432/test',
  DIRECT_URL: 'postgresql://localhost:5432/test',
  JWT_ACCESS_SECRET: 'test-jwt-secret-at-least-32-characters-long',
  PROXY_SHARED_SECRET: 'test-proxy-secret-at-least-32-characters-long',
  ALLOWED_ORIGINS: ['https://madhav-real-estate.pages.dev'],
};

describe('Fastify verifyProxy Security', () => {
  it('rejects direct requests missing or having invalid X-Proxy-Secret', async () => {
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
});
