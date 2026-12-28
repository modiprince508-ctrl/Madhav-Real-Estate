import type { PrismaClient } from '@prisma/client';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { verifyAccessToken } from '../lib/tokens.js';

export interface AuthenticatedAdmin {
  id: string;
  email: string;
  name: string | null;
  role: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    admin?: AuthenticatedAdmin;
  }
}

export function createRequireAdmin(prisma: PrismaClient, jwtSecret: string) {
  return async function requireAdmin(
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      reply.code(401).send({ error: 'Unauthorized' });
      return reply;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      reply.code(401).send({ error: 'Unauthorized' });
      return reply;
    }

    try {
      const claims = await verifyAccessToken(token, jwtSecret);
      const admin = await prisma.adminUser.findUnique({
        where: { id: claims.sub },
        select: { id: true, email: true, name: true, role: true, isActive: true },
      });

      if (!admin || !admin.isActive || admin.role !== 'ADMIN') {
        reply.code(403).send({ error: 'Forbidden' });
        return reply;
      }

      request.admin = {
        id: admin.id,
        email: admin.email,
        name: admin.name,
        role: admin.role,
      };
    } catch {
      reply.code(401).send({ error: 'Unauthorized' });
      return reply;
    }
  };
}
