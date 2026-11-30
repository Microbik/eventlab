import { scryptSync, randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { createDefaultModel, modelToCode } from '@eventlab/domain';

export function hashPassword(password: string): string {
  const salt = randomBytes(8).toString('hex');
  return `scrypt:${salt}:${scryptSync(password, salt, 32).toString('hex')}`;
}

const db = new PrismaClient();

try {
  await db.user.upsert({
    where: { id: 'demo-user' },
    create: {
      id: 'demo-user',
      name: 'Команда EventLab',
      email: 'demo@eventlab.local',
      passwordHash: hashPassword('demo1234')
    },
    update: {}
  });

  const model = createDefaultModel();
  const existing = await db.project.findUnique({ where: { id: 'demo-service-line' } });
  if (!existing) {
    await db.project.create({
      data: {
        id: 'demo-service-line',
        name: model.name,
        description: 'Демонстрационная модель очереди и двух параллельных окон обслуживания.',
        code: modelToCode(model),
        graphJson: JSON.stringify(model),
        ownerId: 'demo-user',
        notes: {
          create: [
            { type: 'sticky', x: 80, y: 20, width: 240, height: 150, content: 'Что хотим показать комиссии?\n\n• живой деплой\n• совместное редактирование\n• запуск модели', fill: '#f2f2f2', zIndex: 1 },
            { type: 'text', x: 360, y: 40, width: 420, height: 60, content: 'План защиты курсового проекта', fill: '#ffffff', zIndex: 1 }
          ]
        }
      }
    });
  }
} finally {
  await db.$disconnect();
}
