import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { PrismaClient } from '@prisma/client';
import { prisma } from '../../db.js';

const registerSchema = z.object({
  name: z.string().trim().min(2).max(60),
  email: z.string().trim().email().max(120),
  password: z.string().min(8).max(120)
});

const loginSchema = z.object({
  email: z.string().trim().email().max(120),
  password: z.string().min(1).max(120)
});

export function hashPassword(password: string): string {
  const salt = randomBytes(8).toString('hex');
  return `scrypt:${salt}:${scryptSync(password, salt, 32).toString('hex')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, salt, digest] = stored.split(':');
  if (scheme !== 'scrypt' || !salt || !digest) return false;
  const candidate = scryptSync(password, salt, 32);
  const expected = Buffer.from(digest, 'hex');
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export async function resolveUserId(db: PrismaClient, request: FastifyRequest): Promise<string | null> {
  const header = request.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return null;
  const session = await db.session.findUnique({ where: { id: token }, include: { user: true } });
  if (!session || session.expiresAt.getTime() < Date.now()) return null;
  return session.userId;
}

export async function requireUserId(db: PrismaClient, request: FastifyRequest, notFound: (message: string) => Error): Promise<string> {
  const userId = await resolveUserId(db, request);
  if (!userId) throw notFound('Требуется вход в систему');
  return userId;
}

export async function authRoutes(app: FastifyInstance, database?: PrismaClient): Promise<void> {
  const db = database ?? prisma;

  app.post('/auth/register', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const body = registerSchema.parse(request.body);
    const existing = await db.user.findUnique({ where: { email: body.email.toLowerCase() } });
    if (existing) throw app.httpErrors.conflict('Пользователь с такой почтой уже есть');
    const user = await db.user.create({
      data: {
        id: `u-${randomBytes(6).toString('hex')}`,
        name: body.name,
        email: body.email.toLowerCase(),
        passwordHash: hashPassword(body.password)
      }
    });
    const session = await db.session.create({
      data: { id: randomBytes(24).toString('hex'), userId: user.id, expiresAt: new Date(Date.now() + 30 * 86_400_000) }
    });
    return reply.code(201).send({ token: session.id, user: { id: user.id, name: user.name, email: user.email } });
  });

  app.post('/auth/login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request) => {
    const body = loginSchema.parse(request.body);
    const user = await db.user.findUnique({ where: { email: body.email.toLowerCase() } });
    if (!user || !verifyPassword(body.password, user.passwordHash)) throw app.httpErrors.unauthorized('Неверная почта или пароль');
    const session = await db.session.create({
      data: { id: randomBytes(24).toString('hex'), userId: user.id, expiresAt: new Date(Date.now() + 30 * 86_400_000) }
    });
    return { token: session.id, user: { id: user.id, name: user.name, email: user.email } };
  });

  app.get('/auth/me', async (request) => {
    const userId = await resolveUserId(db, request);
    if (!userId) throw app.httpErrors.unauthorized('Требуется вход в систему');
    const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
    return { id: user.id, name: user.name, email: user.email };
  });

  app.post('/auth/logout', async (request) => {
    const header = request.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (token) await db.session.deleteMany({ where: { id: token } });
    return { ok: true };
  });
}
