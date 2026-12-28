import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';

function safeEqual(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a).digest();
  const digestB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export function createVerifyProxy(proxySecret: string) {
  return async function verifyProxy(
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> {
    // Allow Railway platform healthchecks directly on /api/v1/health
    if (request.method === 'GET' && request.url.split('?')[0] === '/api/v1/health') {
      return;
    }

    const header = request.headers['x-proxy-secret'];
    const provided = Array.isArray(header) ? header[0] : header;

    if (!provided || !safeEqual(provided, proxySecret)) {
      reply.code(403).send({ error: 'Forbidden: direct upstream access denied' });
      return reply;
    }
  };
}
