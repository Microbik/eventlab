import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createDefaultModel, modelToCode } from '@eventlab/domain';
import { ProjectEditorPage } from '../src/pages/ProjectEditorPage.js';
import { clearSession, setSession } from '../src/lib/user.js';
import type { NoteItem } from '../src/lib/api.js';

type Frame = { type: string; payload: Record<string, unknown> };

class MockSocket {
  static OPEN = 1;
  static instance?: MockSocket;
  readyState = 1;
  sent: Frame[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;

  constructor() {
    MockSocket.instance = this;
  }

  send(frame: string) {
    this.sent.push(JSON.parse(frame) as Frame);
  }

  close() {
    this.readyState = 3;
  }

  receive(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

const graph = createDefaultModel();
const seededNote: NoteItem = {
  id: 'n1', projectId: 'p1', type: 'sticky', x: 40, y: 40, width: 220, height: 160,
  content: 'План защиты', fill: '#ffffff', zIndex: 1, createdById: 'u1', updatedAt: ''
};
const project = {
  id: 'p1', ownerId: 'u1', name: graph.name, description: '', code: modelToCode(graph), graph,
  revision: 1, createdAt: '', updatedAt: '', latestMetrics: null, notes: [seededNote]
};

vi.mock('../src/lib/api.js', () => ({
  ApiError: class ApiError extends Error { details: string[] = []; },
  modelSocketUrl: vi.fn(() => 'ws://localhost/api/ws/model'),
  api: {
    listProjects: vi.fn().mockResolvedValue([]),
    createProject: vi.fn(),
    deleteProject: vi.fn(),
    getProject: vi.fn(),
    updateProject: vi.fn(),
    simulate: vi.fn(),
    saveRun: vi.fn(),
    logout: vi.fn()
  }
}));

const { api } = await import('../src/lib/api.js');

async function renderEditor() {
  vi.mocked(api.getProject).mockResolvedValue(project);
  vi.stubGlobal('WebSocket', MockSocket);
  setSession('token', { id: 'u1', name: 'Owner', email: 'owner@example.com' });
  const result = render(
    <MemoryRouter initialEntries={['/projects/p1']}>
      <Routes><Route path="/projects/:projectId" element={<ProjectEditorPage />} /></Routes>
    </MemoryRouter>
  );
  await screen.findByText('План защиты');
  return result;
}

async function pointer(type: string, target: Element | Window, init: { clientX?: number; clientY?: number } = {}) {
  await act(async () => {
    target.dispatchEvent(new window.MouseEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0, ...init }));
  });
}

async function releasePointer() {
  await pointer('pointerup', window);
}

afterEach(() => {
  cleanup();
  clearSession();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  MockSocket.instance = undefined;
  window.localStorage.clear();
});

describe('редактор модели', () => {
  it('добавляет процесс из палитры справа и открывает его свойства по клику', async () => {
    const { container } = await renderEditor();
    const palette = [...container.querySelectorAll<HTMLButtonElement>('.block-button')];
    expect(palette.map((button) => button.textContent)).toHaveLength(5);

    fireEvent.click(palette.find((button) => button.textContent?.includes('Очередь'))!);
    await waitFor(() => expect(container.querySelectorAll('.model-node')).toHaveLength(5));

    const added = [...container.querySelectorAll<HTMLElement>('.model-node')].at(-1)!;
    await pointer('pointerdown', added, { clientX: 10, clientY: 10 });
    await releasePointer();

    expect(await screen.findByText('Процесс: Очередь')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Название'), { target: { value: 'Очередь к кассе' } });
    fireEvent.change(screen.getByLabelText('Ёмкость очереди'), { target: { value: '7' } });

    await waitFor(() => {
      const saved = MockSocket.instance!.sent.filter((frame) => frame.type === 'model:update').at(-1);
      expect(saved?.payload.code).toContain('Очередь к кассе');
      expect(saved?.payload.code).toContain('capacity=7');
    });
  });

  it('редактирует аннотацию на холсте и отправляет изменения участникам', async () => {
    const { container } = await renderEditor();
    const note = container.querySelector<HTMLElement>('.note')!;
    await pointer('pointerdown', note, { clientX: 10, clientY: 10 });
    await releasePointer();

    expect(await screen.findByText('Аннотация')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Текст'), { target: { value: 'План защиты курса' } });
    fireEvent.click(screen.getByLabelText('Цвет #111111'));

    await waitFor(() => {
      const frame = MockSocket.instance!.sent.filter((entry) => entry.type === 'note:update').at(-1);
      expect(frame?.payload).toMatchObject({ id: 'n1', content: 'План защиты курса', fill: '#111111' });
    });
  });

  it('создаёт заметку инструментом и сохраняет введённый текст после подтверждения сервера', async () => {
    const { container } = await renderEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Заметка' }));
    await pointer('pointerdown', container.querySelector<HTMLElement>('.canvas')!, { clientX: 300, clientY: 200 });
    await releasePointer();

    const createFrame = MockSocket.instance!.sent.find((frame) => frame.type === 'note:create');
    const clientId = createFrame?.payload.clientId as string;
    expect(clientId).toBeTruthy();
    expect(container.querySelectorAll('.note')).toHaveLength(2);

    const editor = container.querySelector<HTMLTextAreaElement>('.note__editor')!;
    fireEvent.change(editor, { target: { value: 'Что показать комиссии' } });

    act(() => {
      MockSocket.instance!.receive({
        type: 'note:created',
        clientId,
        note: { ...seededNote, id: 'n2', content: '', x: 100, y: 100, zIndex: 2 }
      });
    });

    await waitFor(() => {
      const frame = MockSocket.instance!.sent.find((entry) => entry.type === 'note:update' && entry.payload.id === 'n2');
      expect(frame?.payload.content).toBe('Что показать комиссии');
    });
    expect(container.querySelector<HTMLTextAreaElement>('.note__editor')).toHaveValue('Что показать комиссии');
    expect(screen.getByLabelText('Текст')).toHaveValue('Что показать комиссии');
  });

  it('растягивает правую панель перетаскиванием разделителя', async () => {
    const { container } = await renderEditor();
    const resizer = container.querySelector<HTMLElement>('.editor__resizer')!;
    await pointer('pointerdown', resizer, { clientX: 900, clientY: 300 });
    await pointer('pointermove', window, { clientX: 780, clientY: 300 });
    await releasePointer();

    expect(container.querySelector<HTMLElement>('.editor')!.style.getPropertyValue('--panel-width')).toBe('460px');
    expect(window.localStorage.getItem('eventlab:panel-width')).toBe('460');
  });

  it('удаляет выделенную аннотацию клавишей Delete', async () => {
    const { container } = await renderEditor();
    await pointer('pointerdown', container.querySelector<HTMLElement>('.note')!, { clientX: 10, clientY: 10 });
    await releasePointer();
    await screen.findByText('Аннотация');
    fireEvent.keyDown(document.body, { key: 'Delete' });

    await waitFor(() => expect(container.querySelectorAll('.note')).toHaveLength(0));
    expect(MockSocket.instance!.sent.some((frame) => frame.type === 'note:delete' && frame.payload.id === 'n1')).toBe(true);
  });
});
