import type { SimulationModel, SimulationMetrics, SimulationResult } from '@eventlab/domain';
import { clearSession, getToken, setSession, type SessionUser } from './user.js';

export class ApiError extends Error {
  readonly details: string[];

  constructor(message: string, details: string[] = []) {
    super(message);
    this.name = 'ApiError';
    this.details = details;
  }
}

export type NoteType = 'sticky' | 'text' | 'frame';

export interface NoteItem {
  id: string;
  projectId: string;
  type: NoteType;
  x: number;
  y: number;
  width: number;
  height: number;
  content: string;
  fill: string;
  zIndex: number;
  createdById: string | null;
  updatedAt: string;
}

export interface Project {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  code: string;
  graph: SimulationModel;
  revision: number;
  createdAt: string;
  updatedAt: string;
  latestMetrics: SimulationMetrics | null;
  notes: NoteItem[];
}

const baseUrl = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { ...(init.body != null ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init.headers ?? {}) }
  });
  const text = await response.text();
  const payload = text ? JSON.parse(text) : null;
  if (!response.ok) {
    if (response.status === 401) {
      clearSession();
      window.dispatchEvent(new Event('eventlab:unauthorized'));
    }
    throw new ApiError(payload?.error ?? `Ошибка ${response.status}`, payload?.details ?? []);
  }
  return payload as T;
}

async function authenticate(path: string, payload: unknown): Promise<SessionUser> {
  const result = await request<{ token: string; user: SessionUser }>(path, { method: 'POST', body: JSON.stringify(payload) });
  setSession(result.token, result.user);
  return result.user;
}

export const api = {
  register: (payload: { name: string; email: string; password: string }) => authenticate('/api/auth/register', payload),
  login: (payload: { email: string; password: string }) => authenticate('/api/auth/login', payload),
  logout: async () => {
    try {
      await request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
    } finally {
      clearSession();
    }
  },
  listProjects: () => request<Project[]>('/api/projects'),
  createProject: (payload: { name: string; description?: string }) =>
    request<Project>('/api/projects', { method: 'POST', body: JSON.stringify(payload) }),
  getProject: (id: string) => request<Project>(`/api/projects/${id}`),
  updateProject: (id: string, payload: { name?: string; description?: string; code?: string }) =>
    request<Project>(`/api/projects/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteProject: (id: string) => request<void>(`/api/projects/${id}`, { method: 'DELETE' }),
  simulate: (id: string, payload: { horizon?: number; seed?: number }) =>
    request<SimulationResult & { id: string; createdAt: string }>(`/api/projects/${id}/simulations`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  saveRun: (id: string, payload: { metrics: unknown; events: unknown; nodeMetrics: unknown; durationMs: number }) =>
    request<{ ok: boolean }>(`/api/projects/${id}/runs`, { method: 'POST', body: JSON.stringify(payload) })
};

export function modelSocketUrl(projectId: string): string {
  const origin = baseUrl || window.location.origin;
  const url = new URL('/api/ws/model', origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('projectId', projectId);
  url.searchParams.set('token', getToken() ?? '');
  return url.toString();
}
