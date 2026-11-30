import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { parseModel, modelToCode } from '@eventlab/domain';
import type { PrismaClient } from '@prisma/client';
import { prisma } from '../db.js';
import { serializeNote } from '../serializers.js';
import { findAccessibleProject } from '../modules/projects/access.js';

interface ClientSocket {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: 'message', listener: (data: unknown) => void): void;
  on(event: 'close' | 'error', listener: () => void): void;
}

interface Client {
  socket: ClientSocket;
  projectId: string;
  userId: string;
  name: string;
  color: string;
  x: number;
  y: number;
}

const cursorSchema = z.object({ x: z.number().min(-100_000).max(100_000), y: z.number().min(-100_000).max(100_000) });
const updateSchema = z.object({ code: z.string().min(1).max(100_000) });
const noteSchema = z.object({
  id: z.string().min(1).max(100).optional(),
  clientId: z.string().min(1).max(100).optional(),
  type: z.enum(['sticky', 'text', 'frame']),
  x: z.number().min(-100_000).max(100_000),
  y: z.number().min(-100_000).max(100_000),
  width: z.number().min(40).max(5_000),
  height: z.number().min(24).max(5_000),
  content: z.string().max(5_000).default(''),
  fill: z.enum(['#ffffff', '#f2f2f2', '#e4e4e4', '#d4d4d4', '#111111']).default('#ffffff'),
  zIndex: z.number().int().min(0).max(1_000).default(1)
});
const updateNoteSchema = noteSchema.omit({ id: true, clientId: true }).partial();
const deleteNoteSchema = z.object({ id: z.string().min(1).max(100) });
const colors = ['#111111', '#3d3d3d', '#666666', '#888888', '#aaaaaa'];

function presence(clients: Set<Client>) {
  return [...clients].map(({ userId, name, color, x, y }) => ({ userId, name, color, x, y }));
}

export async function registerModelRealtime(app: FastifyInstance, database?: PrismaClient): Promise<void> {
  const db = database ?? prisma;
  const clientsByProject = new Map<string, Set<Client>>();
  const revoke = (projectId: string, userId: string): void => {
    const clients = clientsByProject.get(projectId);
    for (const client of clients ?? []) {
      if (client.userId === userId) {
        clients?.delete(client);
        client.socket.close(1008, 'Access revoked');
      }
    }
  };
  app.eventlabRevocationListeners.add(revoke);
  app.addHook('onClose', async () => { app.eventlabRevocationListeners.delete(revoke); });

  const broadcast = (projectId: string, payload: unknown, exclude?: Client): void => {
    const data = JSON.stringify(payload);
    for (const client of clientsByProject.get(projectId) ?? []) {
      if (client !== exclude && client.socket.readyState === 1) client.socket.send(data);
    }
  };

  app.get('/ws/model', { websocket: true }, (rawSocket, request) => {
    const socket = rawSocket as unknown as ClientSocket;
    const query = new URL(request.url, 'http://localhost').searchParams;
    const projectId = query.get('projectId') ?? '';
    const token = query.get('token') ?? '';
    let client: Client | undefined;

    void (async () => {
      try {
        const session = token ? await db.session.findUnique({ where: { id: token }, include: { user: true } }) : null;
        if (!session || session.expiresAt.getTime() < Date.now()) throw new Error('Требуется вход в систему');
        const project = await findAccessibleProject(db, projectId, session.userId);
        if (!project || socket.readyState !== 1) throw new Error('Проект не найден');
        const userId = session.user.id;
        const name = session.user.name;
        const clients = clientsByProject.get(projectId) ?? new Set<Client>();
        clientsByProject.set(projectId, clients);
        client = {
          socket,
          projectId,
          userId,
          name,
          color: colors[Math.abs([...userId].reduce((sum, char) => sum + char.charCodeAt(0), 0)) % colors.length],
          x: 0,
          y: 0
        };
        clients.add(client);
        socket.send(JSON.stringify({ type: 'connected', userId, revision: project.revision }));
        broadcast(projectId, { type: 'presence', users: presence(clients) });
      } catch {
        socket.close(1008, 'Project not found');
        return;
      }

      socket.on('message', (data) => {
        void (async () => {
          if (!client) return;
          try {
            const session = await db.session.findUnique({ where: { id: token } });
            if (!session || session.expiresAt.getTime() <= Date.now() || !await findAccessibleProject(db, projectId, client.userId)) {
              socket.close(1008, 'Access revoked');
              return;
            }
            const message = JSON.parse(String(data)) as { type?: string; payload?: unknown };
            if (message.type === 'cursor') {
              const payload = cursorSchema.parse(message.payload);
              client.x = payload.x;
              client.y = payload.y;
              broadcast(projectId, {
                type: 'cursor',
                user: { userId: client.userId, name: client.name, color: client.color, x: payload.x, y: payload.y }
              }, client);
              return;
            }
            if (message.type === 'model:update') {
              const payload = updateSchema.parse(message.payload);
              const model = parseModel(payload.code);
              const updated = await db.project.update({
                where: { id: projectId },
                data: {
                  name: model.name,
                  code: modelToCode(model),
                  graphJson: JSON.stringify(model),
                  revision: { increment: 1 }
                }
              });
              broadcast(projectId, {
                type: 'model:updated',
                userId: client.userId,
                revision: updated.revision,
                code: updated.code,
                graph: model
              }, client);
              socket.send(JSON.stringify({ type: 'saved', revision: updated.revision }));
              return;
            }
            if (message.type === 'note:create') {
              const { id: _id, clientId, ...payload } = noteSchema.parse(message.payload);
              const note = await db.note.create({ data: { ...payload, projectId, createdById: client.userId } });
              broadcast(projectId, { type: 'note:created', note: serializeNote(note), clientId });
              return;
            }
            if (message.type === 'note:update') {
              const id = (message.payload as { id?: string })?.id;
              const payload = updateNoteSchema.parse(message.payload);
              const result = await db.note.updateMany({ where: { id, projectId }, data: payload });
              if (!result.count) throw new Error('Заметка не найдена');
              const note = await db.note.findUniqueOrThrow({ where: { id } });
              broadcast(projectId, { type: 'note:updated', note: serializeNote(note) });
              return;
            }
            if (message.type === 'note:delete') {
              const { id } = deleteNoteSchema.parse(message.payload);
              const result = await db.note.deleteMany({ where: { id, projectId } });
              if (result.count) broadcast(projectId, { type: 'note:deleted', id });
            }
          } catch (error) {
            if (socket.readyState === 1) socket.send(JSON.stringify({ type: 'error', error: error instanceof Error ? error.message : 'Ошибка realtime-сообщения' }));
          }
        })();
      });

      socket.on('close', () => {
        if (!client) return;
        const clients = clientsByProject.get(client.projectId);
        clients?.delete(client);
        broadcast(client.projectId, { type: 'presence', users: presence(clients ?? new Set()) });
        if (!clients?.size) clientsByProject.delete(client.projectId);
      });

      socket.on('error', () => {
        if (!client) return;
        clientsByProject.get(client.projectId)?.delete(client);
      });
    })();
  });
}
