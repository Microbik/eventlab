import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { requireUserId } from '../auth/routes.js';

export async function findAccessibleProject(db: PrismaClient, projectId: string, userId: string) {
  return db.project.findFirst({
    where: { id: projectId, OR: [{ ownerId: userId }, { members: { some: { userId } } }] }
  });
}

export async function requireProjectAccess(app: FastifyInstance, db: PrismaClient, request: FastifyRequest, projectId: string) {
  const userId = await requireUserId(db, request, (message) => app.httpErrors.unauthorized(message));
  const project = await findAccessibleProject(db, projectId, userId);
  if (!project) throw app.httpErrors.notFound('Проект не найден');
  return { project, userId };
}

export async function requireProjectOwner(app: FastifyInstance, db: PrismaClient, request: FastifyRequest, projectId: string) {
  const userId = await requireUserId(db, request, (message) => app.httpErrors.unauthorized(message));
  const project = await db.project.findFirst({ where: { id: projectId, ownerId: userId } });
  if (!project) throw app.httpErrors.notFound('Проект не найден');
  return { project, userId };
}
