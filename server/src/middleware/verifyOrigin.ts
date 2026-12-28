import type { FastifyReply, FastifyRequest } from 'fastify';

export function createVerifyOrigin(allowedOrigins: string[]) {
  return async function verifyOrigin(
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> {
    const originHeader = request.headers.origin;
    const origin = Array.isArray(originHeader) ? originHeader[0] : originHeader;

    if (!origin || !allowedOrigins.includes(origin)) {
      reply.code(403).send({ error: 'Forbidden: invalid origin' });
      return reply;
    }
  };
}
