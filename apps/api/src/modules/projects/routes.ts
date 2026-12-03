import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { createDefaultModel, modelToCode, parseModel, simulate } from '@eventlab/domain';
import { Prisma, type PrismaClient } from '@prisma/client';
import { prisma } from '../../db.js';
import { requireUserId } from '../auth/routes.js';
import { serializeProject } from '../../serializers.js';
import { requireProjectAccess, requireProjectOwner } from './access.js';

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(2_000).default(''),
  code: z.string().min(1).max(100_000).optional()
});

const updateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(2_000).optional(),
  code: z.string().min(1).max(100_000).optional()
});

const simulationSchema = z.object({
  horizon: z.number().positive().max(86_400).optional(),
  seed: z.number().int().optional(),
  maxEvents: z.number().int().min(100).max(1_000_000).optional()
});

const liveRunSchema = z.object({
  metrics: z.record(z.string(), z.unknown()),
  events: z.array(z.record(z.string(), z.unknown())),
  nodeMetrics: z.array(z.record(z.string(), z.unknown())),
  durationMs: z.number().int().min(0).max(2_147_483_647)
});

export async function projectRoutes(app: FastifyInstance, database?: PrismaClient): Promise<void> {
  const db = database ?? prisma;

  app.get('/projects', async (request) => {
    const userId = await requireUserId(db, request, (message) => app.httpErrors.unauthorized(message));
    const projects = await db.project.findMany({ where: { OR: [{ ownerId: userId }, { members: { some: { userId } } }] }, orderBy: { updatedAt: 'desc' } });
    return Promise.all(projects.map((project) => serializeProject(db, project)));
  });

  app.post('/projects', async (request, reply) => {
    const userId = await requireUserId(db, request, (message) => app.httpErrors.unauthorized(message));
    const body = createSchema.parse(request.body);
    const model = body.code ? parseModel(body.code) : createDefaultModel();
    model.name = body.name;
    const project = await db.project.create({
      data: {
        name: body.name,
        description: body.description,
        code: modelToCode(model),
        graphJson: JSON.stringify(model),
        ownerId: userId
      }
    });
    return reply.code(201).send(await serializeProject(db, project));
  });

  app.get('/projects/:id/members', async (request) => {
    const { id } = request.params as { id: string };
    await requireProjectOwner(app, db, request, id);
    const members = await db.projectMember.findMany({
      where: { projectId: id }, orderBy: { createdAt: 'asc' },
      select: { user: { select: { id: true, name: true, email: true } } }
    });
    return members.map((member) => member.user);
  });

  app.post('/projects/:id/members', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { userId } = await requireProjectOwner(app, db, request, id);
    const { email } = z.object({ email: z.string().trim().email().max(120) }).parse(request.body);
    const user = await db.user.findUnique({ where: { email: email.toLowerCase() }, select: { id: true, name: true, email: true } });
    if (!user) throw app.httpErrors.notFound('Пользователь не найден');
    if (user.id === userId) throw app.httpErrors.conflict('Владелец уже имеет доступ');
    try {
      await db.projectMember.create({ data: { projectId: id, userId: user.id } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw app.httpErrors.conflict('Пользователь уже участник проекта');
      }
      throw error;
    }
    return reply.code(201).send(user);
  });

  app.delete('/projects/:id/members/:userId', async (request, reply) => {
    const { id, userId } = request.params as { id: string; userId: string };
    await requireProjectOwner(app, db, request, id);
    const result = await db.projectMember.deleteMany({ where: { projectId: id, userId } });
    if (!result.count) throw app.httpErrors.notFound('Участник не найден');
    app.eventlabRevokeProjectMember(id, userId);
    return reply.code(204).send();
  });

  app.get('/projects/:id', async (request) => {
    const { id } = request.params as { id: string };
    const { project } = await requireProjectAccess(app, db, request, id);
    return serializeProject(db, project);
  });

  app.put('/projects/:id', async (request) => {
    const { id } = request.params as { id: string };
    const { project } = await requireProjectAccess(app, db, request, id);
    const body = updateSchema.parse(request.body);
    const model = parseModel(body.code ?? project.code);
    const updated = await db.project.update({
      where: { id },
      data: {
        name: body.name ?? (body.code ? model.name : project.name),
        description: body.description ?? project.description,
        code: modelToCode(model),
        graphJson: JSON.stringify(model),
        revision: { increment: 1 }
      }
    });
    return serializeProject(db, updated);
  });

  app.delete('/projects/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    await requireProjectOwner(app, db, request, id);
    await db.project.delete({ where: { id } });
    return reply.code(204).send();
  });

  app.post('/projects/:id/simulations', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { project } = await requireProjectAccess(app, db, request, id);
    const body = simulationSchema.parse(request.body);
    const model = parseModel(project.code);
    const startedAt = performance.now();
    const result = simulate(model, {
      horizon: body.horizon ?? model.horizon,
      seed: body.seed,
      maxEvents: body.maxEvents
    });
    const durationMs = Math.round(performance.now() - startedAt);
    const run = await db.simulationRun.create({
      data: {
        projectId: id,
        metrics: JSON.stringify(result.metrics),
        events: JSON.stringify(result.events),
        nodeMetrics: JSON.stringify(result.nodeMetrics),
        durationMs
      }
    });
    return reply.code(201).send({ ...result, id: run.id, durationMs, createdAt: run.createdAt });
  });

  app.get('/projects/:id/simulations', async (request) => {
    const { id } = request.params as { id: string };
    await requireProjectAccess(app, db, request, id);
    const runs = await db.simulationRun.findMany({ where: { projectId: id }, orderBy: { createdAt: 'desc' }, take: 20 });
    return runs.map((run) => ({
      id: run.id,
      projectId: run.projectId,
      metrics: JSON.parse(run.metrics),
      nodeMetrics: JSON.parse(run.nodeMetrics),
      eventCount: (JSON.parse(run.events) as unknown[]).length,
      durationMs: run.durationMs,
      createdAt: run.createdAt
    }));
  });

  app.post('/projects/:id/runs', async (request, reply) => {
    const { id } = request.params as { id: string };
    await requireProjectAccess(app, db, request, id);
    const body = liveRunSchema.parse(request.body);
    await db.simulationRun.create({
      data: {
        projectId: id,
        metrics: JSON.stringify(body.metrics),
        events: JSON.stringify(body.events),
        nodeMetrics: JSON.stringify(body.nodeMetrics),
        durationMs: body.durationMs
      }
    });
    return reply.code(201).send({ ok: true });
  });
}
