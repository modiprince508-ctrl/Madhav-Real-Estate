import { loadEnv } from './config/env.js';
import { prisma } from './lib/prisma.js';
import { createR2StorageService } from './lib/r2.js';
import { buildApp } from './app.js';

async function start(): Promise<void> {
  const env = loadEnv();
  const storage = createR2StorageService(env);
  const app = await buildApp({ env, prisma, storage });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Shutting down gracefully');
    await app.close();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: env.PORT, host: '0.0.0.0' });
}

start().catch(async (err) => {
  console.error('Failed to start server:', err);
  await prisma.$disconnect();
  process.exit(1);
});
