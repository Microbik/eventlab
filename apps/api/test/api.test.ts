import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';

const databaseUrl = process.env.TEST_DATABASE_URL ?? 'postgresql://eventlab:eventlab@localhost:5434/eventlab?schema=test';
let db: PrismaClient;
let app: FastifyInstance;
let token = '';
let ownerId = '';
let safeDatabase = false;
const testSuffix = `${Date.now()}-${Math.random().toString(16).slice(2)}@eventlab.test`;
const email = (name: string): string => `${name}-${testSuffix}`;
const auth = (): { authorization: string } => ({ authorization: `Bearer ${token}` });

beforeAll(async () => {
  db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const url = new URL(databaseUrl);
  const localSchema = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname)
    && url.port === '5434' && url.pathname === '/eventlab' && url.searchParams.get('schema') === 'test';
  const dedicatedDatabase = ['localhost', '127.0.0.1', '::1', '[::1]', 'postgres'].includes(url.hostname)
    && url.pathname === '/eventlab_test';
  if (!localSchema && !dedicatedDatabase) {
    throw new Error('API tests require the isolated test schema or eventlab_test database');
  }
  safeDatabase = true;
  app = await buildApp(db);
  await app.ready();
  const registered = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { name: 'Тест', email: email('test'), password: 'password123' }
  });
  expect(registered.statusCode).toBe(201);
  token = registered.json().token;
  ownerId = registered.json().user.id;
}, 60_000);

afterAll(async () => {
  await app?.close();
  if (db && safeDatabase) await db.user.deleteMany({ where: { email: { endsWith: testSuffix } } });
  await db?.$disconnect();
});

describe('API', () => {
  it('registers, logs in and hides foreign projects', async () => {
    const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: auth() });
    expect(me.statusCode).toBe(200);

    const other = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { name: 'Другой', email: email('other'), password: 'password123' }
    });
    const created = await app.inject({ method: 'POST', url: '/api/projects', headers: auth(), payload: { name: 'Мой проект' } });
    expect(created.statusCode).toBe(201);

    const foreignList = await app.inject({ method: 'GET', url: '/api/projects', headers: { authorization: `Bearer ${other.json().token}` } });
    expect(foreignList.json()).toHaveLength(0);

    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: email('test'), password: 'password123' } });
    expect(login.statusCode).toBe(200);
  });

  it('creates, updates and simulates a project', async () => {
    const created = await app.inject({ method: 'POST', url: '/api/projects', headers: auth(), payload: { name: 'API test', description: 'Test' } });
    expect(created.statusCode).toBe(201);
    const project = created.json();
    expect(project.graph.nodes).toHaveLength(4);

    const updated = await app.inject({
      method: 'PUT',
      url: `/api/projects/${project.id}`,
      headers: auth(),
      payload: { code: project.code.replace('horizon=120', 'horizon=60') }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().graph.horizon).toBe(60);

    const simulated = await app.inject({
      method: 'POST',
      url: `/api/projects/${project.id}/simulations`,
      headers: auth(),
      payload: { horizon: 60, seed: 10 }
    });
    expect(simulated.statusCode).toBe(201);
    expect(simulated.json().metrics.generated).toBeGreaterThan(0);
    expect(simulated.json().metrics.completed).toBeGreaterThan(0);

    const history = await app.inject({ method: 'GET', url: `/api/projects/${project.id}/simulations`, headers: auth() });
    expect(history.json()).toHaveLength(1);
  });

  it('rejects an invalid model with useful errors', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: auth(),
      payload: { name: 'Broken', code: '@startmodel\nmodel "Broken"\nsource input\nsink output\n@endmodel' }
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().details.join(' ')).toContain('исходящей связи');
  });

  it('removed the custom block and board endpoints and serves notes with the project', async () => {
    const projectResponse = await app.inject({ method: 'POST', url: '/api/projects', headers: auth(), payload: { name: 'Legacy routes' } });
    const project = projectResponse.json();
    expect(project.notes).toEqual([]);
    expect((await app.inject({ method: 'POST', url: '/api/blocks', headers: auth(), payload: { projectId: project.id, name: 'Fast server', kind: 'service' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/blocks?projectId=${project.id}`, headers: auth() })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/projects/${project.id}/board`, headers: auth() })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: `/api/projects/${project.id}/board/items`, headers: auth(), payload: { type: 'sticky', x: 0, y: 0, width: 100, height: 100 } })).statusCode).toBe(404);
  });

  it('enforces membership on every project resource and revokes access', async () => {
    const created = await app.inject({ method: 'POST', url: '/api/projects', headers: auth(), payload: { name: 'Access control' } });
    const project = created.json();
    const registered = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { name: 'Member', email: email('member'), password: 'password123' } });
    const member = registered.json().user;
    const memberAuth = { authorization: `Bearer ${registered.json().token}` };
    const checks = [
      { method: 'GET', url: `/api/projects/${project.id}` },
      { method: 'PUT', url: `/api/projects/${project.id}`, payload: { description: 'Changed' } },
      { method: 'DELETE', url: `/api/projects/${project.id}` },
      { method: 'GET', url: `/api/projects/${project.id}/simulations` },
      { method: 'POST', url: `/api/projects/${project.id}/simulations`, payload: {} },
      { method: 'POST', url: `/api/projects/${project.id}/runs`, payload: { metrics: {}, events: [], nodeMetrics: [], durationMs: 0 } },
      { method: 'GET', url: `/api/projects/${project.id}/members` },
      { method: 'POST', url: `/api/projects/${project.id}/members`, payload: { email: email('member') } },
      { method: 'DELETE', url: `/api/projects/${project.id}/members/${member.id}` }
    ] as const;
    for (const check of checks) {
      expect((await app.inject({ ...check, headers: memberAuth })).statusCode, `${check.method} ${check.url}`).toBe(404);
      expect((await app.inject(check)).statusCode, `anonymous ${check.method} ${check.url}`).toBe(401);
    }
    const invite = await app.inject({ method: 'POST', url: `/api/projects/${project.id}/members`, headers: auth(), payload: { email: ` ${email('member').toUpperCase()} ` } });
    expect(invite.statusCode).toBe(201);
    expect(invite.json()).toEqual(member);
    expect((await app.inject({ method: 'POST', url: `/api/projects/${project.id}/members`, headers: auth(), payload: { email: member.email } })).statusCode).toBe(409);
    expect((await app.inject({ method: 'GET', url: `/api/projects/${project.id}/members`, headers: auth() })).json()).toEqual([member]);
    expect((await app.inject({ method: 'GET', url: '/api/projects', headers: memberAuth })).json().some((p: { id: string }) => p.id === project.id)).toBe(true);
    expect((await app.inject({ method: 'PUT', url: `/api/projects/${project.id}`, headers: memberAuth, payload: { description: 'Shared' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/api/projects/${project.id}/members`, headers: memberAuth })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/api/projects/${project.id}`, headers: memberAuth })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/api/projects/${project.id}/members/${member.id}`, headers: auth() })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: `/api/projects/${project.id}`, headers: memberAuth })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/projects', headers: memberAuth })).json()).toHaveLength(0);
  });

  it('broadcasts shared model edits to other participants', async () => {
    const created = await app.inject({ method: 'POST', url: '/api/projects', headers: auth(), payload: { name: 'Shared' } });
    const project = created.json();
    const guest = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { name: 'Борис', email: email('boris'), password: 'password123' }
    });
    const guestToken = guest.json().token;
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as { port: number };
    for (const path of ['/api/ws/model']) {
      const forbidden = await connect(port, project.id, guestToken, path);
      expect(await socketClose(forbidden)).toBe(1008);
    }
    const invite = await app.inject({ method: 'POST', url: `/api/projects/${project.id}/members`, headers: auth(), payload: { email: email('boris') } });
    expect(invite.statusCode).toBe(201);
    const anna = await connect(port, project.id, token);
    await nextMessage(anna, 'connected');
    const boris = await connect(port, project.id, guestToken);
    await nextMessage(boris, 'connected');

    const incoming = nextMessage(boris, 'model:updated');
    const code = project.code.replace(/model "[^"]*"/, 'model "Общая правка"');
    anna.send(JSON.stringify({ type: 'model:update', payload: { code } }));
    const message = await incoming;
    expect(message.graph?.name).toBe('Общая правка');
    expect(message.userId).toBe(ownerId);

    const stored = await app.inject({ method: 'GET', url: `/api/projects/${project.id}`, headers: auth() });
    expect(stored.json().graph.name).toBe('Общая правка');

    const noteCreated = nextMessage(boris, 'note:created');
    anna.send(JSON.stringify({ type: 'note:create', payload: { type: 'sticky', x: 40, y: 60, width: 220, height: 160, content: 'План защиты', clientId: 'c1' } }));
    const noteMessage = await noteCreated;
    expect(noteMessage.note?.content).toBe('План защиты');
    expect(noteMessage.clientId).toBe('c1');

    const noteUpdated = nextMessage(boris, 'note:updated');
    anna.send(JSON.stringify({ type: 'note:update', payload: { id: noteMessage.note?.id, content: 'Обновлено' } }));
    expect((await noteUpdated).note?.content).toBe('Обновлено');

    const withNotes = await app.inject({ method: 'GET', url: `/api/projects/${project.id}`, headers: auth() });
    expect(withNotes.json().notes).toHaveLength(1);
    expect(withNotes.json().notes[0].content).toBe('Обновлено');

    const noteDeleted = nextMessage(boris, 'note:deleted');
    anna.send(JSON.stringify({ type: 'note:delete', payload: { id: noteMessage.note?.id } }));
    expect((await noteDeleted).id).toBe(noteMessage.note?.id);
    expect((await app.inject({ method: 'GET', url: `/api/projects/${project.id}`, headers: auth() })).json().notes).toEqual([]);

    const invalid = nextMessage(anna, 'error');
    anna.send(JSON.stringify({ type: 'model:update', payload: { code: '@startmodel\nmodel "X"\nsource a\n@endmodel' } }));
    expect((await invalid).error).toContain('исходящей связи');

    const modelClosed = socketClose(boris);
    const revoked = await app.inject({ method: 'DELETE', url: `/api/projects/${project.id}/members/${guest.json().user.id}`, headers: auth() });
    expect(revoked.statusCode).toBe(204);
    expect(await modelClosed).toBe(1008);
    const forbidden = await connect(port, project.id, guestToken, '/api/ws/model');
    expect(await socketClose(forbidden)).toBe(1008);
    anna.close();
  });
});

function connect(port: number, projectId: string, sessionToken: string, path = '/api/ws/model'): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}${path}?projectId=${projectId}&token=${sessionToken}`);
    socket.addEventListener('open', () => resolve(socket), { once: true });
    socket.addEventListener('error', () => reject(new Error('WebSocket error')), { once: true });
  });
}

function socketClose(socket: WebSocket): Promise<number> {
  return new Promise((resolve) => socket.addEventListener('close', (event) => resolve(event.code), { once: true }));
}

type ServerMessage = { type: string; userId?: string; error?: string; graph?: { name: string }; clientId?: string; id?: string; note?: { id: string; content: string } };

function nextMessage(socket: WebSocket, type: string): Promise<ServerMessage> {
  return new Promise((resolve) => {
    const handler = (event: MessageEvent): void => {
      const message = JSON.parse(String(event.data)) as { type: string };
      if (message.type !== type) return;
      socket.removeEventListener('message', handler);
      resolve(message as ServerMessage);
    };
    socket.addEventListener('message', handler);
  });
}
