import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import type { BlockDefinition, LiveNodeState, SimulationModel } from '@eventlab/domain';
import { modelToCode, parseModel, ModelParseError } from '@eventlab/domain';
import { ApiError, api, modelSocketUrl, type NoteItem, type NoteType, type Project } from '../lib/api.js';
import { clearSession, getToken, getUserId } from '../lib/user.js';
import { Topbar } from '../components/Topbar.js';
import { ModelCanvas, type NoteTool, type Selection } from '../components/editor/ModelCanvas.js';
import { ProcessPalette } from '../components/editor/ProcessPalette.js';
import { PropertiesPanel } from '../components/editor/PropertiesPanel.js';
import { CodeView } from '../components/editor/CodeView.js';
import { RuntimeWindow, type RuntimeHandle } from '../components/editor/RuntimeWindow.js';
import { addBlockNode, addEdge, removeEdge, removeNode } from '../lib/model.js';

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

type Peer = { userId: string; name: string; color: string; x: number; y: number };

type ModelServerMessage =
  | { type: 'connected'; userId: string; revision: number }
  | { type: 'presence'; users: Peer[] }
  | { type: 'cursor'; user: Peer }
  | { type: 'model:updated'; userId: string; revision: number; code: string; graph: SimulationModel }
  | { type: 'saved'; revision: number }
  | { type: 'note:created'; note: NoteItem; clientId?: string }
  | { type: 'note:updated'; note: NoteItem }
  | { type: 'note:deleted'; id: string }
  | { type: 'error'; error: string };

const NOTE_SIZES: Record<NoteType, { width: number; height: number }> = {
  sticky: { width: 220, height: 160 },
  text: { width: 320, height: 80 },
  frame: { width: 420, height: 300 }
};

const NOTE_TOOLS: { id: NoteType; label: string }[] = [
  { id: 'sticky', label: 'Заметка' },
  { id: 'text', label: 'Текст' },
  { id: 'frame', label: 'Рамка' }
];

const PANEL_MIN = 260;
const PANEL_MAX = 640;
const PANEL_DEFAULT = 340;
const PANEL_WIDTH_KEY = 'eventlab:panel-width';
const PALETTE_COLLAPSED_KEY = 'eventlab:palette-collapsed';

function readPanelWidth(): number {
  const stored = Number(window.localStorage.getItem(PANEL_WIDTH_KEY));
  return Number.isFinite(stored) && stored >= PANEL_MIN && stored <= PANEL_MAX ? stored : PANEL_DEFAULT;
}

export function ProjectEditorPage({ initialView = 'model' }: { initialView?: 'model' | 'code' }) {
  const { projectId = '' } = useParams();
  const location = useLocation();
  const view = location.pathname.endsWith('/code') ? 'code' : initialView;

  const [project, setProject] = useState<Project | null>(null);
  const [graph, setGraph] = useState<SimulationModel | null>(null);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [selection, setSelection] = useState<Selection>(null);
  const [noteTool, setNoteTool] = useState<NoteTool>('select');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const panelWidthRef = useRef(readPanelWidth());
  const [panelWidth, setPanelWidth] = useState(panelWidthRef.current);
  const [paletteCollapsed, setPaletteCollapsed] = useState(() => window.localStorage.getItem(PALETTE_COLLAPSED_KEY) === '1');
  const [codeDraft, setCodeDraft] = useState('');
  const [codeErrors, setCodeErrors] = useState<string[]>([]);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [runtimeOpen, setRuntimeOpen] = useState(false);
  const [runSpeed, setRunSpeed] = useState(1);
  const [runHorizon, setRunHorizon] = useState('');
  const runtimeRef = useRef<RuntimeHandle>(null);
  const [liveNodes, setLiveNodes] = useState<Record<string, LiveNodeState>>({});
  const [memberOpen, setMemberOpen] = useState(false);
  const [memberEmail, setMemberEmail] = useState('');
  const [memberBusy, setMemberBusy] = useState(false);
  const [memberMessage, setMemberMessage] = useState<string | null>(null);
  const [memberError, setMemberError] = useState<string | null>(null);
  const [peers, setPeers] = useState<Peer[]>([]);
  const [collabState, setCollabState] = useState<'connecting' | 'online' | 'offline'>('connecting');

  const savedCode = useRef('');
  const graphRef = useRef<SimulationModel | null>(null);
  const notesRef = useRef<NoteItem[]>([]);
  const editingNoteRef = useRef<string | null>(null);
  const queuedMessages = useRef<string[]>([]);
  const history = useRef<{ past: SimulationModel[]; future: SimulationModel[] }>({ past: [], future: [] });
  const socketRef = useRef<WebSocket | null>(null);
  const remoteUpdate = useRef(false);
  const pendingCode = useRef<string | null>(null);
  const pendingSocket = useRef(false);
  const userId = useMemo(() => getUserId(), []);
  graphRef.current = graph;
  notesRef.current = notes;

  useEffect(() => {
    let active = true;
    async function load() {
      const projectResponse = await api.getProject(projectId);
      if (!active) return;
      setProject(projectResponse);
      setGraph(projectResponse.graph);
      setNotes(projectResponse.notes);
      setCodeDraft(projectResponse.code);
      savedCode.current = projectResponse.code;
      setSaveState('saved');
    }
    load().catch((cause) => {
      if (active) setSaveError(cause instanceof ApiError ? cause.message : 'Не удалось загрузить проект');
    });
    return () => { active = false; };
  }, [projectId]);

  const setEditing = useCallback((noteId: string | null) => {
    editingNoteRef.current = noteId;
    setEditingNoteId(noteId);
  }, []);

  const sendQueued = useCallback((type: string, payload: unknown) => {
    const socket = socketRef.current;
    const frame = JSON.stringify({ type, payload });
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(frame);
      return;
    }
    if (queuedMessages.current.length < 50) queuedMessages.current.push(frame);
  }, []);

  useEffect(() => {
    if (!projectId) return;
    const socket = new WebSocket(modelSocketUrl(projectId));
    socketRef.current = socket;
    socket.onopen = () => {
      setCollabState('online');
      const frames = queuedMessages.current;
      queuedMessages.current = [];
      for (const frame of frames) socket.send(frame);
    };
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data as string) as ModelServerMessage;
      if (message.type === 'presence') {
        setPeers(message.users.filter((user) => user.userId !== userId));
      } else if (message.type === 'cursor') {
        setPeers((current) => {
          const rest = current.filter((user) => user.userId !== message.user.userId);
          return [...rest, message.user];
        });
      } else if (message.type === 'model:updated') {
        remoteUpdate.current = true;
        savedCode.current = message.code;
        setGraph(message.graph);
        setCodeDraft(message.code);
        setCodeErrors([]);
        setSaveState('saved');
        setProject((current) => (current ? { ...current, code: message.code, graph: message.graph, revision: message.revision } : current));
      } else if (message.type === 'note:created') {
        const tempId = message.clientId ? `temp-${message.clientId}` : '';
        const temporary = notesRef.current.find((note) => note.id === tempId);
        const note = temporary ? { ...message.note, content: temporary.content } : message.note;
        notesRef.current = [...notesRef.current.filter((entry) => entry.id !== tempId), note];
        setNotes(notesRef.current);
        if (temporary) {
          setSelection((current) => (current?.type === 'note' && current.id === tempId ? { type: 'note', id: note.id } : current));
          if (editingNoteRef.current === tempId) setEditing(note.id);
          if (note.content !== message.note.content) {
            const { type, x, y, width, height, content, fill, zIndex } = note;
            socket.send(JSON.stringify({ type: 'note:update', payload: { id: note.id, type, x, y, width, height, content, fill, zIndex } }));
          }
        }
      } else if (message.type === 'note:updated') {
        notesRef.current = notesRef.current.map((note) => (note.id === message.note.id
          ? (editingNoteRef.current === note.id ? { ...message.note, content: note.content } : message.note)
          : note));
        setNotes(notesRef.current);
      } else if (message.type === 'note:deleted') {
        notesRef.current = notesRef.current.filter((note) => note.id !== message.id);
        setNotes(notesRef.current);
      } else if (message.type === 'saved') {
        if (pendingSocket.current && pendingCode.current !== null) savedCode.current = pendingCode.current;
        pendingCode.current = null;
        pendingSocket.current = false;
        if (graphRef.current && modelToCode(graphRef.current) === savedCode.current) {
          setSaveState('saved');
          setSaveError(null);
        }
        setProject((current) => (current ? { ...current, name: graphRef.current?.name ?? current.name, code: savedCode.current, revision: message.revision } : current));
      } else if (message.type === 'error') {
        if (pendingSocket.current) pendingCode.current = null;
        pendingSocket.current = false;
        setSaveState('error');
        setSaveError(message.error);
      }
    };
    socket.onclose = () => {
      setCollabState('offline');
      if (pendingSocket.current) {
        pendingCode.current = null;
        pendingSocket.current = false;
        setProject((current) => current ? { ...current } : current);
      }
    };
    socket.onerror = () => setCollabState('offline');
    return () => {
      socket.onclose = null;
      socket.close();
      pendingCode.current = null;
      pendingSocket.current = false;
      queuedMessages.current = [];
      socketRef.current = null;
    };
  }, [projectId, userId, setEditing]);

  const sendModel = useCallback((code: string) => {
    if (socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type: 'model:update', payload: { code } }));
  }, []);

  const sendCursor = useCallback((x: number, y: number) => {
    if (socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type: 'cursor', payload: { x, y } }));
  }, []);

  const commit = useCallback((updater: (current: SimulationModel) => SimulationModel, record = true) => {
    setGraph((current) => {
      if (!current) return current;
      if (record) {
        history.current.past.push(current);
        if (history.current.past.length > 80) history.current.past.shift();
        history.current.future = [];
      }
      return updater(current);
    });
  }, []);

  useEffect(() => {
    if (!graph || !project) return;
    if (remoteUpdate.current) {
      remoteUpdate.current = false;
      return;
    }
    const code = modelToCode(graph);
    setCodeDraft((current) => (current === code ? current : code));
    setCodeErrors([]);
    if (pendingCode.current !== null) {
      setSaveState('saving');
      return;
    }
    if (code === savedCode.current) {
      setSaveState((current) => (current === 'error' ? 'saved' : current));
      setSaveError(null);
      return;
    }
    setSaveState('saving');
    const timeout = window.setTimeout(async () => {
      if (socketRef.current?.readyState === WebSocket.OPEN) {
        pendingCode.current = code;
        pendingSocket.current = true;
        sendModel(code);
        return;
      }
      pendingCode.current = code;
      try {
        const updated = await api.updateProject(project.id, { code });
        pendingCode.current = null;
        savedCode.current = updated.code;
        setProject(updated);
        setNotes(updated.notes);
        if (graphRef.current && modelToCode(graphRef.current) === updated.code) setSaveState('saved');
        setSaveError(null);
      } catch (cause) {
        pendingCode.current = null;
        setSaveState('error');
        setSaveError(cause instanceof ApiError ? [...cause.details].join(' ') || cause.message : 'Ошибка сохранения');
      }
    }, 400);
    return () => window.clearTimeout(timeout);
  }, [graph, project, sendModel]);

  function createNote(type: NoteType, point: { x: number; y: number }) {
    const clientId = crypto.randomUUID();
    const size = NOTE_SIZES[type];
    const note: NoteItem = {
      id: `temp-${clientId}`,
      projectId,
      type,
      x: Math.round(point.x - size.width / 2),
      y: Math.round(point.y - size.height / 2),
      width: size.width,
      height: size.height,
      content: '',
      fill: '#ffffff',
      zIndex: notes.reduce((max, entry) => Math.max(max, entry.zIndex), 0) + 1,
      createdById: userId,
      updatedAt: new Date().toISOString()
    };
    setNotes((current) => [...current, note]);
    notesRef.current = [...notesRef.current, note];
    setSelection({ type: 'note', id: note.id });
    setEditing(note.id);
    setNoteTool('select');
    const { type: noteType, x, y, width, height, content, fill, zIndex } = note;
    sendQueued('note:create', { type: noteType, x, y, width, height, content, fill, zIndex, clientId });
  }

  function changeNote(id: string, patch: Partial<NoteItem>, persist: boolean) {
    const existing = notesRef.current.find((note) => note.id === id);
    if (!existing) return;
    const next = { ...existing, ...patch };
    notesRef.current = notesRef.current.map((note) => (note.id === id ? next : note));
    setNotes(notesRef.current);
    if (persist && !id.startsWith('temp-')) {
      const { type, x, y, width, height, content, fill, zIndex } = next;
      sendQueued('note:update', { id, type, x, y, width, height, content, fill, zIndex });
    }
  }

  const deleteNote = useCallback((id: string) => {
    notesRef.current = notesRef.current.filter((note) => note.id !== id);
    setNotes(notesRef.current);
    if (!id.startsWith('temp-')) sendQueued('note:delete', { id });
    setSelection((current) => (current?.type === 'note' && current.id === id ? null : current));
    if (editingNoteRef.current === id) setEditing(null);
  }, [sendQueued, setEditing]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (target.closest('input, textarea, select, [contenteditable="true"]')) return;
      if ((event.key === 'Delete' || event.key === 'Backspace') && selection) {
        event.preventDefault();
        if (selection.type === 'node' && graphRef.current) {
          commit((current) => removeNode(current, selection.id));
        } else if (selection.type === 'edge' && graphRef.current) {
          commit((current) => removeEdge(current, selection.id));
        } else if (selection.type === 'note') {
          deleteNote(selection.id);
        }
        setSelection(null);
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [commit, selection, deleteNote]);

  function undo() {
    const previous = history.current.past.pop();
    if (!previous || !graphRef.current) return;
    history.current.future.push(graphRef.current);
    setGraph(previous);
  }

  function redo() {
    const next = history.current.future.pop();
    if (!next || !graphRef.current) return;
    history.current.past.push(graphRef.current);
    setGraph(next);
  }

  function collapsePalette(collapsed: boolean) {
    setPaletteCollapsed(collapsed);
    window.localStorage.setItem(PALETTE_COLLAPSED_KEY, collapsed ? '1' : '0');
  }

  function startPanelResize(event: ReactPointerEvent) {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = panelWidthRef.current;
    const onMove = (pointer: PointerEvent) => {
      const next = Math.min(PANEL_MAX, Math.max(PANEL_MIN, startWidth + (startX - pointer.clientX)));
      panelWidthRef.current = next;
      setPanelWidth(next);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.localStorage.setItem(PANEL_WIDTH_KEY, String(panelWidthRef.current));
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  const handleLive = useCallback((nodes: LiveNodeState[] | null) => {
    setLiveNodes(nodes ? Object.fromEntries(nodes.map((node) => [node.nodeId, node])) : {});
  }, []);

  useEffect(() => {
    if (runtimeOpen) runtimeRef.current?.start();
  }, [runtimeOpen]);

  const startRun = useCallback(() => {
    if (runtimeOpen) runtimeRef.current?.start();
    else setRuntimeOpen(true);
  }, [runtimeOpen]);
  const pauseRun = useCallback(() => runtimeRef.current?.pause(), []);
  const resetRun = useCallback(() => runtimeRef.current?.reset(), []);

  async function addMember(event: FormEvent) {
    event.preventDefault();
    const email = memberEmail.trim();
    if (!email) return;
    setMemberBusy(true);
    setMemberError(null);
    setMemberMessage(null);
    try {
      const token = getToken();
      const baseUrl = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');
      const response = await fetch(`${baseUrl}/api/projects/${encodeURIComponent(projectId)}/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ email })
      });
      if (response.status === 401) {
        clearSession();
        window.dispatchEvent(new Event('eventlab:unauthorized'));
      }
      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        const error = payload && typeof payload === 'object' && 'message' in payload && typeof payload.message === 'string'
          ? payload.message : payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string'
            ? payload.error : `Ошибка ${response.status}`;
        throw new Error(error);
      }
      setMemberEmail('');
      setMemberMessage('Участник добавлен.');
    } catch (cause) {
      setMemberError(cause instanceof Error ? cause.message : 'Не удалось добавить участника');
    } finally {
      setMemberBusy(false);
    }
  }

  function applyCode(code: string) {
    try {
      const parsed = parseModel(code);
      setCodeErrors([]);
      commit(() => parsed);
      return true;
    } catch (cause) {
      setCodeErrors(cause instanceof ModelParseError ? cause.errors : [cause instanceof Error ? cause.message : 'Ошибка']);
      return false;
    }
  }

  const selectedNode = useMemo(
    () => (graph && selection?.type === 'node' ? graph.nodes.find((node) => node.id === selection.id) ?? null : null),
    [graph, selection]
  );
  const selectedNote = useMemo(
    () => (selection?.type === 'note' ? notes.find((note) => note.id === selection.id) ?? null : null),
    [notes, selection]
  );

  const runtimeWindow = runtimeOpen && project && graph ? (
    <RuntimeWindow
      ref={runtimeRef}
      projectId={project.id}
      graph={graph}
      speed={runSpeed}
      horizon={runHorizon}
      onClose={() => setRuntimeOpen(false)}
      onLive={handleLive}
    />
  ) : null;

  function addBlock(block: BlockDefinition, position: { x: number; y: number }) {
    commit((current) => addBlockNode(current, block, position));
  }

  if (!graph || !project) {
    return (
      <div className="app">
        <Topbar />
        <main className="page">
          <p className="muted">{saveError ?? 'Загрузка проекта...'}</p>
        </main>
      </div>
    );
  }

  return (
    <div className="app">
      <Topbar
        inline={
          <input
            className="input topbar__name"
            value={graph.name}
            aria-label="Название модели"
            readOnly={view === 'code'}
            title={view === 'code' ? 'Название меняется в режиме модели или через код' : undefined}
            onChange={(event) => commit((current) => ({ ...current, name: event.target.value }), false)}
          />
        }
        actions={
          <>
            {view === 'code' ? (
              <button className="button button--icon" type="button" aria-label="Прогон модели" title="Прогон модели" onClick={() => setRuntimeOpen(true)}>
                <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 1.2 L10.8 6 L2.5 10.8 Z" fill="currentColor" /></svg>
              </button>
            ) : null}
            {view === 'model' ? (
              <span className="presence" aria-label="Участники онлайн">
                <span className={`presence__dot presence__dot--${collabState}`} />
                <span className="muted">{collabState === 'online' ? `Онлайн: ${peers.length + 1}` : collabState === 'connecting' ? 'Подключение...' : 'Офлайн'}</span>
                {peers.map((peer) => (
                  <span key={peer.userId} className="presence__chip" style={{ borderColor: peer.color }} title={peer.name}>
                    <span className="presence__mark" style={{ background: peer.color }} />
                    {peer.name}
                  </span>
                ))}
              </span>
            ) : null}
            <Link className="button button--ghost" to="/">Проекты</Link>
            <Link className={`button ${view === 'model' ? 'button--active' : 'button--ghost'}`} to={`/projects/${projectId}`}>Модель</Link>
            <Link className={`button ${view === 'code' ? 'button--active' : 'button--ghost'}`} to={`/projects/${projectId}/code`}>Код</Link>
            {project.ownerId === userId ? <button className="button button--ghost" type="button" onClick={() => setMemberOpen(true)}>Добавить участника</button> : null}
            <button className="button button--ghost" type="button" onClick={undo} disabled={!history.current.past.length}>Undo</button>
            <button className="button button--ghost" type="button" onClick={redo} disabled={!history.current.future.length}>Redo</button>
            <span className="status" aria-live="polite">
              <span className="status__dot" />
              {view === 'code' && codeDraft !== modelToCode(graph)
                ? 'Черновик не применён'
                : saveState === 'saving' ? 'Сохранение...' : saveState === 'error' ? `Ошибка: ${saveError}` : `Сохранено, ревизия ${project.revision}`}
            </span>
          </>
        }
      />

      {view === 'model' ? (
        <div className="editor" style={{ '--panel-width': `${panelWidth}px`, '--palette-width': paletteCollapsed ? '44px' : '230px' } as CSSProperties}>
          {paletteCollapsed ? (
            <aside className="editor__palette editor__palette--collapsed">
              <button className="button button--small" type="button" aria-label="Развернуть панель процессов" title="Развернуть панель" onClick={() => collapsePalette(false)}>›</button>
            </aside>
          ) : (
            <aside className="editor__palette">
              <ProcessPalette
                onAdd={(block) => addBlock(block, { x: 120 + graph.nodes.length * 40, y: 120 + (graph.nodes.length % 5) * 40 })}
                onCollapse={() => collapsePalette(true)}
              />
              <section className="panel-section">
                <div className="panel-section__header">Аннотации</div>
                <div className="panel-section__body">
                  {NOTE_TOOLS.map((tool) => (
                    <button
                      key={tool.id}
                      type="button"
                      className={`button button--small ${noteTool === tool.id ? 'button--active' : 'button--ghost'}`}
                      aria-pressed={tool.id === noteTool}
                      title="Выберите инструмент, затем кликните по холсту. Повторный клик по инструменту — отмена."
                      onClick={() => setNoteTool((current) => (current === tool.id ? 'select' : tool.id))}
                    >
                      {tool.label}
                    </button>
                  ))}
                  <p className="muted">Клик по холсту добавит аннотацию, двойной клик — правка текста, Delete — удаление.</p>
                </div>
              </section>
            </aside>
          )}

          <div className="editor__main">
            <ModelCanvas
              graph={graph}
              notes={notes}
              noteTool={noteTool}
              editingNoteId={editingNoteId}
              selection={selection}
              onSelect={setSelection}
              onDragStart={() => { if (graphRef.current) { history.current.past.push(graphRef.current); history.current.future = []; } }}
              onMoveNode={(id, x, y) => commit((current) => ({ ...current, nodes: current.nodes.map((node) => (node.id === id ? { ...node, x, y } : node)) }), false)}
              onDropBlock={addBlock}
              onConnect={(from, to) => {
                try {
                  commit((current) => addEdge(current, from, to));
                } catch (cause) {
                  setSaveError(cause instanceof Error ? cause.message : 'Не удалось соединить блоки');
                }
              }}
              onNoteCreate={createNote}
              onNoteChange={changeNote}
              onNoteEdit={setEditing}
              peers={peers}
              onCursor={sendCursor}
              live={liveNodes}
            />
          </div>

          <div
            className="editor__resizer"
            role="separator"
            aria-orientation="vertical"
            title="Перетащите, чтобы изменить ширину панели"
            onPointerDown={startPanelResize}
          />

          <aside className="editor__panel">
            {runtimeOpen ? runtimeWindow : (
            <PropertiesPanel
              graph={graph}
              node={selectedNode}
              note={selectedNote}
              onNodeChange={(patch) => selectedNode && commit((current) => ({ ...current, nodes: current.nodes.map((node) => (node.id === selectedNode.id ? { ...node, ...patch } : node)) }))}
              onNodeConfigChange={(patch) => selectedNode && commit((current) => ({
                ...current,
                nodes: current.nodes.map((node) => (node.id === selectedNode.id ? { ...node, config: { ...node.config, ...patch } } : node))
              }))}
              onNodeDelete={() => { if (selectedNode) commit((current) => removeNode(current, selectedNode.id)); setSelection(null); }}
              onModelChange={(patch) => commit((current) => ({ ...current, ...patch }))}
              onNoteChange={(patch) => selectedNote && changeNote(selectedNote.id, patch, true)}
              onNoteDelete={() => selectedNote && deleteNote(selectedNote.id)}
            />
            )}
          </aside>

          <footer className="editor__dock">
            <button className="button button--primary button--small" type="button" aria-label="Запустить прогон" onClick={startRun}>
              <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 1.2 L10.8 6 L2.5 10.8 Z" fill="currentColor" /></svg>
              Запустить
            </button>
            <button className="button button--small" type="button" onClick={pauseRun} disabled={!runtimeOpen}>Пауза</button>
            <button className="button button--ghost button--small" type="button" onClick={resetRun} disabled={!runtimeOpen}>Сброс</button>
            <label className="editor__dock-field">
              Горизонт (пусто = ∞)
              <input
                className="input"
                type="number"
                min={1}
                value={runHorizon}
                placeholder="∞"
                aria-label="Горизонт моделирования"
                onChange={(event) => setRunHorizon(event.target.value)}
              />
            </label>
            <label className="editor__dock-field editor__dock-field--speed">
              Скорость: {runSpeed}×
              <input
                type="range"
                min={0.25}
                max={8}
                step={0.25}
                value={runSpeed}
                aria-label="Скорость прогона"
                onChange={(event) => setRunSpeed(Number(event.target.value))}
              />
            </label>
            <span className="spacer" />
            <span className="muted">Управление прогоном: запуск, пауза, сброс, горизонт и скорость симуляции.</span>
          </footer>
        </div>
      ) : (
        <div className="editor editor--code">
          <CodeView code={codeDraft} errors={codeErrors} onChange={setCodeDraft} onApply={applyCode} />
        </div>
      )}

      {view === 'code' ? runtimeWindow : null}

      {memberOpen ? (
        <div className="modal-backdrop" role="presentation" onClick={() => setMemberOpen(false)}>
          <form className="modal" onClick={(event) => event.stopPropagation()} onSubmit={addMember}>
            <h2>Добавить участника</h2>
            <p className="muted">Владелец проекта может добавить зарегистрированного пользователя по почте.</p>
            <label>
              <span className="label">Почта участника</span>
              <input className="input" type="email" required value={memberEmail} onChange={(event) => setMemberEmail(event.target.value)} />
            </label>
            {memberError ? <p className="error-text" role="alert">{memberError}</p> : null}
            {memberMessage ? <p role="status">{memberMessage}</p> : null}
            <div className="row">
              <button className="button button--primary" type="submit" disabled={memberBusy || !memberEmail.trim()}>{memberBusy ? 'Добавление...' : 'Добавить'}</button>
              <button className="button" type="button" onClick={() => setMemberOpen(false)}>Закрыть</button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
