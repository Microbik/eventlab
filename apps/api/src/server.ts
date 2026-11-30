import { config as loadEnv } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';

loadEnv({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });
import { prisma } from './db.js';

const port = Number(process.env.PORT ?? 3001);
const host = process.env.HOST ?? '0.0.0.0';
const app = await buildApp(prisma);

try {
  await app.listen({ port, host });
} catch (error) {
  app.log.error(error);
  await prisma.$disconnect();
  process.exit(1);
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await app.close();
    await prisma.$disconnect();
    process.exit(0);
  });
}
