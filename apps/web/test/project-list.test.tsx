import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createDefaultModel, modelToCode } from '@eventlab/domain';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ProjectListPage } from '../src/pages/ProjectListPage.js';
import { ProjectEditorPage } from '../src/pages/ProjectEditorPage.js';
import { clearSession, setSession } from '../src/lib/user.js';
import { api } from '../src/lib/api.js';

vi.mock('../src/lib/api.js', () => ({
  ApiError: class ApiError extends Error { details: string[] = []; },
  modelSocketUrl: vi.fn(() => 'ws://localhost/api/ws/model'),
  api: {
    listProjects: vi.fn().mockResolvedValue([{
      id: 'p1',
      name: 'Касса',
      description: 'Тест',
      code: '',
      graph: { version: 1, name: 'Касса', horizon: 120, seed: 42, nodes: [{ id: 'a' }, { id: 'b' }], edges: [] },
      revision: 2,
      createdAt: '2026-01-01T10:00:00.000Z',
      updatedAt: '2026-01-02T10:00:00.000Z',
      latestMetrics: { completed: 18, utilization: 0.64 }
    }]),
    createProject: vi.fn(),
    deleteProject: vi.fn(),
    getProject: vi.fn(),
    updateProject: vi.fn(),
    logout: vi.fn()
  }
}));

afterEach(() => {
  cleanup();
  clearSession();
  vi.unstubAllGlobals();
});

describe('ProjectListPage', () => {
  it('renders projects from API', async () => {
    render(<MemoryRouter><ProjectListPage /></MemoryRouter>);
    expect(await screen.findByText('Касса')).toBeInTheDocument();
    expect(screen.getByText('18')).toBeInTheDocument();
    expect(api.listProjects).toHaveBeenCalledOnce();
  });
});

describe('ProjectEditorPage', () => {
  it('saves applied code and adds a collaborator by email', async () => {
    const graph = createDefaultModel();
    const project = {
      id: 'p1', ownerId: 'u1', name: graph.name, description: '', code: modelToCode(graph), graph,
      revision: 1, createdAt: '', updatedAt: '', latestMetrics: null, notes: []
    };
    vi.mocked(api.getProject).mockResolvedValue(project);
    vi.mocked(api.updateProject).mockImplementation(async (_id, payload) => ({ ...project, code: payload.code ?? project.code, revision: 2 }));
    class OfflineSocket {
      static OPEN = 1;
      readyState = 3;
      close() {}
    }
    vi.stubGlobal('WebSocket', OfflineSocket);
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 201 });
    vi.stubGlobal('fetch', fetchMock);
    setSession('token', { id: 'u1', name: 'Owner', email: 'owner@example.com' });
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={['/projects/p1/code']}><Routes><Route path="/projects/:projectId/code" element={<ProjectEditorPage initialView="code" />} /></Routes></MemoryRouter>);
    const editor = await screen.findByLabelText('Код модели');
    const changed = modelToCode({ ...graph, name: 'Изменённая модель' });
    fireEvent.change(editor, { target: { value: changed } });
    expect(editor).toHaveValue(changed);
    await user.click(screen.getByRole('button', { name: 'Применить к модели' }));
    await waitFor(() => expect(api.updateProject).toHaveBeenCalledWith('p1', { code: changed }));
    await user.click(screen.getByRole('button', { name: 'Добавить участника' }));
    await user.type(screen.getByLabelText('Почта участника'), 'member@example.com');
    await user.click(screen.getByRole('button', { name: 'Добавить' }));
    await screen.findByText('Участник добавлен.');
    expect(fetchMock).toHaveBeenCalledWith('/api/projects/p1/members', expect.objectContaining({
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token' }, body: JSON.stringify({ email: 'member@example.com' })
    }));
    fetchMock.mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({ message: 'Только владелец' }) });
    await user.type(screen.getByLabelText('Почта участника'), 'other@example.com');
    await user.click(screen.getByRole('button', { name: 'Добавить' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Только владелец');
  });
});
