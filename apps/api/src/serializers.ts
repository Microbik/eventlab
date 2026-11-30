import type { PrismaClient, Note as NoteRow, Project as ProjectRow } from '@prisma/client';
import { parseModel } from '@eventlab/domain';

export function serializeNote(note: NoteRow) {
  return {
    id: note.id,
    projectId: note.projectId,
    type: note.type,
    x: note.x,
    y: note.y,
    width: note.width,
    height: note.height,
    content: note.content,
    fill: note.fill,
    zIndex: note.zIndex,
    createdById: note.createdById,
    updatedAt: note.updatedAt
  };
}

export async function listNotes(db: PrismaClient, projectId: string) {
  const notes = await db.note.findMany({ where: { projectId }, orderBy: [{ zIndex: 'asc' }, { createdAt: 'asc' }] });
  return notes.map(serializeNote);
}

export async function serializeProject(db: PrismaClient, project: ProjectRow) {
  const [latestRun, notes] = await Promise.all([
    db.simulationRun.findFirst({ where: { projectId: project.id }, orderBy: { createdAt: 'desc' } }),
    listNotes(db, project.id)
  ]);
  return {
    id: project.id,
    ownerId: project.ownerId,
    name: project.name,
    description: project.description,
    code: project.code,
    graph: parseModel(project.code),
    revision: project.revision,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    latestMetrics: latestRun ? JSON.parse(latestRun.metrics) : null,
    notes
  };
}
