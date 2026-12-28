import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import type { PrismaClient } from '@prisma/client';
import Fastify, { type FastifyInstance } from 'fastify';
import type { AppEnv } from './config/env.js';
import { createR2StorageService, type StorageService } from './lib/r2.js';
import { createVerifyProxy } from './middleware/verifyProxy.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerPublicRoutes } from './routes/public.js';

export interface BuildAppOptions {
  env: AppEnv;
  prisma: PrismaClient;
  storage?: StorageService;
  logger?: boolean;
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const {
    env,
    prisma,
    storage = createR2StorageService(env),
    logger = env.NODE_ENV !== 'test',
  } = options;

  const app = Fastify({
    logger: logger
      ? {
          redact: [
            'req.headers.authorization',
            'req.headers.cookie',
            'req.headers["x-proxy-secret"]',
          ],
        }
      : false,
    trustProxy: true,
  });

  await app.register(helmet, {
    contentSecurityPolicy: false,
  });

  await app.register(cors, {
    origin: env.ALLOWED_ORIGINS,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });

  await app.register(cookie);

  await app.register(multipart, {
    limits: {
      fileSize: 10 * 1024 * 1024, // 10 MB per image
      files: 10,
    },
  });

  await app.register(rateLimit, {
    global: true,
    max: 120,
    timeWindow: '1 minute',
    keyGenerator: (request) => {
      const cfIp = request.headers['x-client-ip'];
      const clientIp = Array.isArray(cfIp) ? cfIp[0] : cfIp;
      return clientIp?.trim() || request.ip;
    },
  });

  app.setErrorHandler((err, _request, reply) => {
    const statusCode =
      typeof (err as { statusCode?: unknown }).statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 500;

    if (statusCode >= 500) {
      app.log.error(err);
      return reply.code(statusCode).send({ error: 'Internal server error' });
    }

    return reply.code(statusCode).send({
      error: err instanceof Error ? err.message : 'Request failed',
    });
  });

  // Enforce Cloudflare Pages Function proxy secret on all routes except /api/v1/health
  app.addHook('onRequest', createVerifyProxy(env.PROXY_SHARED_SECRET));

  await registerHealthRoutes(app, prisma);
  await registerAuthRoutes(app, prisma, env);
  await registerPublicRoutes(app, prisma);
  await registerAdminRoutes(app, prisma, env, storage);

  return app;
}
