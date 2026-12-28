import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';

export async function registerHealthRoutes(
  app: FastifyInstance,
  prisma: PrismaClient
): Promise<void> {
  app.get('/api/v1/health', async (_request, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return reply.code(200).send({
        ok: true,
        db: 'connected',
        timestamp: new Date().toISOString(),
      });
    } catch {
      return reply.code(503).send({
        ok: false,
        db: 'disconnected',
      });
    }
  });
}
