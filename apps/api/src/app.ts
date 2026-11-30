import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import sensible from '@fastify/sensible';
import websocket from '@fastify/websocket';
import { ZodError } from 'zod';
import { ModelParseError } from '@eventlab/domain';
import type { PrismaClient } from '@prisma/client';
import { projectRoutes } from './modules/projects/routes.js';
import { authRoutes } from './modules/auth/routes.js';
import { registerModelRealtime } from './realtime/model.js';

declare module 'fastify' {
  interface FastifyInstance {
    eventlabRevokeProjectMember(projectId: string, userId: string): void;
    eventlabRevocationListeners: Set<(projectId: string, userId: string) => void>;
  }
}

export async function buildApp(database?: PrismaClient): Promise<FastifyInstance> {
  const app = Fastify({
    trustProxy: true,
    logger: {
      serializers: {
        req(request) {
          return { method: request.method, url: request.url?.split('?')[0], hostname: request.hostname, remoteAddress: request.ip };
        }
      }
    }
  });
  const revocationListeners = new Set<(projectId: string, userId: string) => void>();
  app.decorate('eventlabRevocationListeners', revocationListeners);
  app.decorate('eventlabRevokeProjectMember', (projectId: string, userId: string) => {
    for (const listener of revocationListeners) listener(projectId, userId);
  });
  const corsOrigin = process.env.CORS_ORIGIN?.trim();
  await app.register(cors, { origin: corsOrigin ? corsOrigin.split(',') : true });
  await app.register(rateLimit, { global: true, max: 300, timeWindow: '1 minute' });
  await app.register(sensible);
  await app.register(websocket, { options: { maxPayload: 1_000_000 } });

  app.setErrorHandler(function (error: Error & { statusCode?: number; errors?: string[] }, _request, reply) {
    if (error instanceof ModelParseError || error.name === 'ModelParseError') {
      const details = error.errors ?? error.message.split('\n');
      return reply.code(400).send({ error: 'Модель содержит ошибки', details });
    }
    if (error instanceof ZodError) {
      return reply.code(400).send({ error: 'Некорректные данные', details: error.issues.map((issue) => issue.message) });
    }
    if (error.statusCode && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ error: error.message });
    }
    app.log.error(error);
    return reply.code(500).send({ error: 'Внутренняя ошибка сервера' });
  });

  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'Маршрут не найден' }));

  await app.register(async (api) => {
    await authRoutes(api, database);
    await projectRoutes(api, database);
    await registerModelRealtime(api, database);
    api.get('/health', async () => ({ status: 'ok', timestamp: new Date().toISOString() }));
  }, { prefix: '/api' });

  return app;
}
