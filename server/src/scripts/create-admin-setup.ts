import type { PrismaClient } from '@prisma/client';
import { generateOpaqueToken, hashToken } from '../lib/tokens.js';

export async function provisionAdminSetupToken(params: {
  prisma: PrismaClient;
  id?: string;
  email: string;
  name?: string;
  ttlMinutes?: number;
}): Promise<{ adminId: string; setupToken: string; expiresAt: Date }> {
  const email = params.email.trim().toLowerCase();
  const setupToken = generateOpaqueToken();
  const tokenHash = hashToken(setupToken);
  const expiresAt = new Date(Date.now() + (params.ttlMinutes ?? 30) * 60 * 1000);

  const admin = await params.prisma.$transaction(async (tx) => {
    const existing = await tx.adminUser.findUnique({ where: { email } });
    const record = existing
      ? await tx.adminUser.update({
          where: { id: existing.id },
          data: { isActive: true, name: params.name ?? existing.name },
        })
      : await tx.adminUser.create({
          data: {
            ...(params.id ? { id: params.id } : {}),
            email,
            name: params.name ?? null,
            role: 'ADMIN',
            isActive: true,
            passwordHash: null,
          },
        });

    await tx.adminSetupToken.create({
      data: {
        adminId: record.id,
        tokenHash,
        expiresAt,
      },
    });

    return record;
  });

  return { adminId: admin.id, setupToken, expiresAt };
}
