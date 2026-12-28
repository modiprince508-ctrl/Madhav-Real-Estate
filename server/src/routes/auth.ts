import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppEnv } from '../config/env.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { generateOpaqueToken, hashToken, signAccessToken } from '../lib/tokens.js';
import { createRequireAdmin } from '../middleware/requireAdmin.js';
import { createVerifyOrigin } from '../middleware/verifyOrigin.js';

const REFRESH_COOKIE_NAME = 'mre_refresh';
const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

const loginBodySchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(128),
});

const setupPasswordBodySchema = z.object({
  token: z.string().min(32).max(128),
  newPassword: z.string().min(12, 'Password must be at least 12 characters').max(128),
});

export async function registerAuthRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  env: AppEnv
): Promise<void> {
  const verifyOrigin = createVerifyOrigin(env.ALLOWED_ORIGINS);
  const requireAdmin = createRequireAdmin(prisma, env.JWT_ACCESS_SECRET);
  const isProd = env.NODE_ENV === 'production';

  const baseCookieOptions = {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax' as const,
    path: '/api/v1/auth',
  };

  const setCookieOptions = {
    ...baseCookieOptions,
    maxAge: Math.floor(REFRESH_TTL_MS / 1000),
  };

  // POST /api/v1/auth/login
  app.post(
    '/api/v1/auth/login',
    {
      preHandler: [verifyOrigin],
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '15 minutes',
        },
      },
    },
    async (request, reply) => {
      const parsed = loginBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid credentials payload' });
      }

      const email = parsed.data.email.trim().toLowerCase();
      const admin = await prisma.adminUser.findUnique({
        where: { email },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          isActive: true,
          passwordHash: true,
        },
      });

      if (!admin || !admin.isActive || !admin.passwordHash) {
        return reply.code(401).send({ error: 'Invalid email or password' });
      }

      const valid = await verifyPassword(admin.passwordHash, parsed.data.password);
      if (!valid) {
        return reply.code(401).send({ error: 'Invalid email or password' });
      }

      const refreshToken = generateOpaqueToken();
      const tokenHash = hashToken(refreshToken);
      const expiresAt = new Date(Date.now() + REFRESH_TTL_MS);

      await prisma.$transaction(async (tx) => {
        await tx.adminSession.create({
          data: {
            adminId: admin.id,
            tokenHash,
            expiresAt,
            ipAddress: request.ip,
            userAgent: request.headers['user-agent'] ?? null,
          },
        });
        await tx.adminUser.update({
          where: { id: admin.id },
          data: { lastLoginAt: new Date() },
        });
      });

      const accessToken = await signAccessToken(
        { sub: admin.id, email: admin.email, role: admin.role },
        env.JWT_ACCESS_SECRET
      );

      reply.setCookie(REFRESH_COOKIE_NAME, refreshToken, setCookieOptions);
      return reply.code(200).send({
        accessToken,
        user: {
          id: admin.id,
          email: admin.email,
          name: admin.name,
          role: admin.role,
        },
      });
    }
  );

  // POST /api/v1/auth/refresh
  app.post(
    '/api/v1/auth/refresh',
    {
      preHandler: [verifyOrigin],
      config: {
        rateLimit: {
          max: 30,
          timeWindow: '15 minutes',
        },
      },
    },
    async (request, reply) => {
      const rawRefresh = request.cookies[REFRESH_COOKIE_NAME];
      if (!rawRefresh) {
        return reply.code(401).send({ error: 'Missing refresh token' });
      }

      const tokenHash = hashToken(rawRefresh);
      const nextRefreshToken = generateOpaqueToken();
      const nextTokenHash = hashToken(nextRefreshToken);
      const now = new Date();
      const nextExpiresAt = new Date(now.getTime() + REFRESH_TTL_MS);

      const outcome = await prisma.$transaction(async (tx) => {
        const session = await tx.adminSession.findUnique({
          where: { tokenHash },
          include: {
            admin: {
              select: { id: true, email: true, name: true, role: true, isActive: true },
            },
          },
        });

        if (!session) {
          return { status: 'invalid' as const };
        }

        // Refresh-token reuse detection: revoke all sessions for this admin
        if (session.revokedAt !== null) {
          await tx.adminSession.updateMany({
            where: { adminId: session.adminId, revokedAt: null },
            data: { revokedAt: now },
          });
          return { status: 'revoked' as const };
        }

        if (session.expiresAt <= now || !session.admin.isActive) {
          await tx.adminSession.updateMany({
            where: { id: session.id, revokedAt: null },
            data: { revokedAt: now },
          });
          return { status: 'expired' as const };
        }

        // Atomic compare-and-swap to prevent concurrent refresh race conditions
        const updated = await tx.adminSession.updateMany({
          where: { id: session.id, revokedAt: null },
          data: { revokedAt: now },
        });

        if (updated.count !== 1) {
          await tx.adminSession.updateMany({
            where: { adminId: session.adminId, revokedAt: null },
            data: { revokedAt: now },
          });
          return { status: 'revoked' as const };
        }

        await tx.adminSession.create({
          data: {
            adminId: session.adminId,
            tokenHash: nextTokenHash,
            expiresAt: nextExpiresAt,
            ipAddress: request.ip,
            userAgent: request.headers['user-agent'] ?? null,
          },
        });

        return { status: 'ok' as const, admin: session.admin };
      });

      if (outcome.status !== 'ok') {
        reply.clearCookie(REFRESH_COOKIE_NAME, baseCookieOptions);
        return reply.code(401).send({
          error:
            outcome.status === 'revoked'
              ? 'Session revoked'
              : outcome.status === 'expired'
                ? 'Session expired'
                : 'Invalid refresh token',
        });
      }

      const accessToken = await signAccessToken(
        {
          sub: outcome.admin.id,
          email: outcome.admin.email,
          role: outcome.admin.role,
        },
        env.JWT_ACCESS_SECRET
      );

      reply.setCookie(REFRESH_COOKIE_NAME, nextRefreshToken, setCookieOptions);
      return reply.code(200).send({
        accessToken,
        user: {
          id: outcome.admin.id,
          email: outcome.admin.email,
          name: outcome.admin.name,
          role: outcome.admin.role,
        },
      });
    }
  );

  // POST /api/v1/auth/setup-password
  app.post(
    '/api/v1/auth/setup-password',
    {
      preHandler: [verifyOrigin],
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '15 minutes',
        },
      },
    },
    async (request, reply) => {
      const parsed = setupPasswordBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'Invalid setup payload',
          details: parsed.error.flatten().fieldErrors,
        });
      }

      const tokenHash = hashToken(parsed.data.token);
      const setupRecord = await prisma.adminSetupToken.findUnique({
        where: { tokenHash },
        include: { admin: { select: { id: true, isActive: true } } },
      });

      if (
        !setupRecord ||
        setupRecord.usedAt !== null ||
        setupRecord.expiresAt <= new Date() ||
        !setupRecord.admin.isActive
      ) {
        return reply.code(400).send({ error: 'Invalid or expired setup token' });
      }

      const newHash = await hashPassword(parsed.data.newPassword);
      const now = new Date();

      const completed = await prisma.$transaction(async (tx) => {
        const consumed = await tx.adminSetupToken.updateMany({
          where: { id: setupRecord.id, usedAt: null },
          data: { usedAt: now },
        });
        if (consumed.count !== 1) return false;

        await tx.adminUser.update({
          where: { id: setupRecord.adminId },
          data: { passwordHash: newHash },
        });
        await tx.adminSession.updateMany({
          where: { adminId: setupRecord.adminId, revokedAt: null },
          data: { revokedAt: now },
        });
        return true;
      });

      if (!completed) {
        return reply.code(400).send({ error: 'Invalid or expired setup token' });
      }

      return reply.code(200).send({ ok: true });
    }
  );

  // POST /api/v1/auth/logout
  app.post(
    '/api/v1/auth/logout',
    {
      preHandler: [verifyOrigin],
    },
    async (request, reply) => {
      const rawRefresh = request.cookies[REFRESH_COOKIE_NAME];
      if (rawRefresh) {
        const tokenHash = hashToken(rawRefresh);
        await prisma.adminSession.updateMany({
          where: { tokenHash, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      reply.clearCookie(REFRESH_COOKIE_NAME, baseCookieOptions);
      return reply.code(200).send({ ok: true });
    }
  );

  // GET /api/v1/auth/me
  app.get(
    '/api/v1/auth/me',
    {
      preHandler: [requireAdmin],
    },
    async (request, reply) => {
      return reply.code(200).send({ user: request.admin });
    }
  );
}
