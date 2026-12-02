import { useCallback, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { BlockDefinition, Distribution, GraphNode, LiveNodeState, SimulationModel } from '@eventlab/domain';
import { BUILT_IN_BLOCKS, NODE_LABELS } from '@eventlab/domain';
import type { NoteItem, NoteType } from '../../lib/api.js';
import { nodePort, outputPorts } from '../../lib/model.js';

export type Selection = { type: 'node' | 'edge' | 'note'; id: string } | null;

export type Peer = { userId: string; name: string; color: string; x: number; y: number };

export type NoteTool = 'select' | NoteType;

const NODE_WIDTH = 210;
const NODE_HEIGHT = 88;
const MIN_NOTE_WIDTH = 120;
const MIN_NOTE_HEIGHT = 60;

interface ModelCanvasProps {
  graph: SimulationModel;
  notes: NoteItem[];
  noteTool: NoteTool;
  editingNoteId: string | null;
  selection: Selection;
  onSelect: (selection: Selection) => void;
  onDragStart: () => void;
  onMoveNode: (id: string, x: number, y: number) => void;
  onDropBlock: (block: BlockDefinition, position: { x: number; y: number }) => void;
  onConnect: (from: string, to: string) => void;
  onNoteCreate: (type: NoteType, point: { x: number; y: number }) => void;
  onNoteChange: (id: string, patch: Partial<NoteItem>, persist: boolean) => void;
  onNoteEdit: (id: string | null) => void;
  peers?: Peer[];
  onCursor?: (x: number, y: number) => void;
  live?: Record<string, LiveNodeState>;
}

interface ViewState { x: number; y: number; zoom: number }

type Interaction =
  | { type: 'pan'; startX: number; startY: number; originX: number; originY: number }
  | { type: 'node'; id: string; offsetX: number; offsetY: number }
  | { type: 'note'; id: string; offsetX: number; offsetY: number }
  | { type: 'note-resize'; id: string; width: number; height: number; startX: number; startY: number }
  | { type: 'connect'; from: string; portIndex: number };

const NOTE_LABELS: Record<NoteType, string> = { sticky: 'Заметка', text: 'Текст', frame: 'Рамка' };

function formatDistribution(value: unknown): string {
  const distribution = value as Distribution;
  if (!distribution || typeof distribution !== 'object') return '—';
  if (distribution.type === 'constant') return `const ${distribution.value}`;
  if (distribution.type === 'uniform') return `uniform ${distribution.min}–${distribution.max}`;
  return `exp mean ${distribution.mean}`;
}

function nodeSummary(node: GraphNode): string {
  if (node.kind === 'source') return formatDistribution(node.config.interval);
  if (node.kind === 'queue') return `capacity ${node.config.capacity ?? '—'}`;
  if (node.kind === 'service') return `${node.config.servers ?? 1} × ${formatDistribution(node.config.duration)}`;
  if (node.kind === 'gate') return `p=${node.config.probability ?? 0.5}`;
  return 'учёт завершений';
}

function edgePath(from: { x: number; y: number }, to: { x: number; y: number }): string {
  const dx = Math.max(50, Math.abs(to.x - from.x) * 0.45);
  return `M ${from.x} ${from.y} C ${from.x + dx} ${from.y}, ${to.x - dx} ${to.y}, ${to.x} ${to.y}`;
}

export function ModelCanvas(props: ModelCanvasProps) {
  const {
    graph, notes, noteTool, editingNoteId, selection, onSelect, onDragStart, onMoveNode, onDropBlock,
    onConnect, onNoteCreate, onNoteChange, onNoteEdit, peers = [], onCursor, live
  } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const interaction = useRef<Interaction | null>(null);
  const cursorAt = useRef(0);
  const [view, setView] = useState<ViewState>({ x: 40, y: 30, zoom: 0.9 });
  const [connection, setConnection] = useState<{ from: string; portIndex: number; x: number; y: number } | null>(null);
  const nodeById = useMemo(() => new Map(graph.nodes.map((node) => [node.id, node])), [graph.nodes]);
  const graphRef = useRef(graph);
  graphRef.current = graph;

  function toModel(clientX: number, clientY: number) {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: (clientX - rect.left - view.x) / view.zoom, y: (clientY - rect.top - view.y) / view.zoom };
  }

  const fit = useCallback(() => {
    const rect = containerRef.current?.getBoundingClientRect();
    const nodes = graphRef.current.nodes;
    if (!rect || !nodes.length) return;
    const minX = Math.min(...nodes.map((node) => node.x));
    const minY = Math.min(...nodes.map((node) => node.y));
    const maxX = Math.max(...nodes.map((node) => node.x + NODE_WIDTH));
    const maxY = Math.max(...nodes.map((node) => node.y + NODE_HEIGHT));
    const zoom = Math.max(0.35, Math.min(1.4, (rect.width - 120) / (maxX - minX), (rect.height - 120) / (maxY - minY)));
    setView({
      zoom,
      x: (rect.width - (maxX - minX) * zoom) / 2 - minX * zoom,
      y: (rect.height - (maxY - minY) * zoom) / 2 - minY * zoom
    });
  }, []);

  useLayoutEffect(fit, [fit]);

  function begin(next: Interaction, event: ReactPointerEvent) {
    interaction.current = next;
    const move = (pointer: PointerEvent) => handleMove(pointer);
    const up = () => {
      handleUp();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    event.preventDefault();
  }

  function handleMove(event: PointerEvent) {
    const current = interaction.current;
    if (!current) return;
    const point = toModel(event.clientX, event.clientY);
    if (current.type === 'pan') {
      setView((state) => ({ ...state, x: current.originX + event.clientX - current.startX, y: current.originY + event.clientY - current.startY }));
    } else if (current.type === 'node') {
      onMoveNode(current.id, Math.round(point.x - current.offsetX), Math.round(point.y - current.offsetY));
    } else if (current.type === 'note') {
      onNoteChange(current.id, { x: Math.round(point.x - current.offsetX), y: Math.round(point.y - current.offsetY) }, false);
    } else if (current.type === 'note-resize') {
      onNoteChange(current.id, {
        width: Math.max(MIN_NOTE_WIDTH, Math.round(current.width + (point.x - current.startX))),
        height: Math.max(MIN_NOTE_HEIGHT, Math.round(current.height + (point.y - current.startY)))
      }, false);
    } else {
      setConnection({ from: current.from, portIndex: current.portIndex, ...point });
    }
  }

  function handleUp() {
    const current = interaction.current;
    if (current && (current.type === 'note' || current.type === 'note-resize')) onNoteChange(current.id, {}, true);
    interaction.current = null;
    setConnection(null);
  }

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    function onWheel(event: WheelEvent) {
      event.preventDefault();
      const rect = element!.getBoundingClientRect();
      const mouseX = event.clientX - rect.left;
      const mouseY = event.clientY - rect.top;
      setView((state) => {
        const zoom = Math.max(0.35, Math.min(2.4, state.zoom * Math.exp(-event.deltaY * 0.0012)));
        const ratio = zoom / state.zoom;
        return { zoom, x: mouseX - (mouseX - state.x) * ratio, y: mouseY - (mouseY - state.y) * ratio };
      });
    }
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  const outgoingIndex = new Map<string, number>();
  const edges = graph.edges.flatMap((edge) => {
    const from = nodeById.get(edge.from);
    const to = nodeById.get(edge.to);
    if (!from || !to) return [];
    const portIndex = outgoingIndex.get(edge.from) ?? 0;
    outgoingIndex.set(edge.from, portIndex + 1);
    const source = nodePort(from, portIndex, 'out');
    const target = nodePort(to, 0, 'in');
    return [{ edge, path: edgePath(source, target) }];
  });

  const connectionSource = connection ? nodeById.get(connection.from) : undefined;
  const tempPath = connection && connectionSource
    ? edgePath(nodePort(connectionSource, connection.portIndex, 'out'), { x: connection.x, y: connection.y })
    : null;

  const orderedNotes = useMemo(() => [...notes].sort((a, b) => a.zIndex - b.zIndex), [notes]);

  return (
    <div
      className={`canvas ${noteTool === 'select' ? '' : 'canvas--tool-active'}`}
      ref={containerRef}
      style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${24 * view.zoom}px ${24 * view.zoom}px` }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        if (noteTool !== 'select') {
          const point = toModel(event.clientX, event.clientY);
          onNoteCreate(noteTool, point);
          return;
        }
        onSelect(null);
        begin({ type: 'pan', startX: event.clientX, startY: event.clientY, originX: view.x, originY: view.y }, event);
      }}
      onDragOver={(event) => event.preventDefault()}
      onPointerMove={(event) => {
        if (!onCursor) return;
        const now = performance.now();
        if (now - cursorAt.current < 60) return;
        cursorAt.current = now;
        const point = toModel(event.clientX, event.clientY);
        onCursor(Math.round(point.x), Math.round(point.y));
      }}
      onDrop={(event) => {
        event.preventDefault();
        const blockId = event.dataTransfer.getData('application/eventlab-block');
        const block = BUILT_IN_BLOCKS.find((item) => item.id === blockId);
        if (!block) return;
        const point = toModel(event.clientX, event.clientY);
        onDropBlock(block, { x: point.x - NODE_WIDTH / 2, y: point.y - NODE_HEIGHT / 2 });
      }}
    >
      <div className="canvas__stage" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
        {peers.map((peer) => (
          <div key={peer.userId} className="peer-cursor" style={{ transform: `translate(${peer.x}px, ${peer.y}px) scale(${1 / view.zoom})` }}>
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <path d="M1 1 L13 6 L6.5 7.5 L4.5 13 Z" fill={peer.color} stroke="#ffffff" strokeWidth="1" />
            </svg>
            <span className="peer-cursor__label" style={{ background: peer.color }}>{peer.name}</span>
          </div>
        ))}

        {orderedNotes.map((note) => {
          const selected = selection?.type === 'note' && selection.id === note.id;
          const editing = editingNoteId === note.id;
          return (
            <div
              key={note.id}
              className={`note note--${note.type} ${selected ? 'note--selected' : ''} ${editing ? 'note--editing' : ''}`}
              style={{
                transform: `translate(${note.x}px, ${note.y}px)`,
                width: note.width,
                height: note.height,
                zIndex: note.zIndex,
                background: note.type === 'frame' ? 'transparent' : note.fill,
                color: note.fill === '#111111' ? '#ffffff' : '#111111'
              }}
              role="button"
              tabIndex={0}
              aria-label={`${NOTE_LABELS[note.type]} ${note.content}`.trim()}
              onPointerDown={(event) => {
                if (event.button !== 0 || editing) return;
                event.stopPropagation();
                onSelect({ type: 'note', id: note.id });
                const point = toModel(event.clientX, event.clientY);
                begin({ type: 'note', id: note.id, offsetX: point.x - note.x, offsetY: point.y - note.y }, event);
              }}
              onDoubleClick={(event) => {
                event.stopPropagation();
                onSelect({ type: 'note', id: note.id });
                onNoteEdit(note.id);
              }}
            >
              {editing ? (
                <textarea
                  className="note__editor"
                  autoFocus
                  value={note.content}
                  placeholder="Текст аннотации..."
                  onChange={(event) => onNoteChange(note.id, { content: event.target.value }, false)}
                  onBlur={() => {
                    onNoteChange(note.id, {}, true);
                    onNoteEdit(null);
                  }}
                  onPointerDown={(event) => event.stopPropagation()}
                />
              ) : (
                <div className="note__content">{note.content}</div>
              )}
              {selected ? (
                <span
                  className="note__handle"
                  role="button"
                  aria-label="Изменить размер"
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    const point = toModel(event.clientX, event.clientY);
                    begin({ type: 'note-resize', id: note.id, width: note.width, height: note.height, startX: point.x, startY: point.y }, event);
                  }}
                />
              ) : null}
            </div>
          );
        })}

        <svg className="canvas__edges" style={{ overflow: 'visible', width: 1, height: 1 }}>
          {edges.map(({ edge, path }) => (
            <g key={edge.id}>
              <path className="canvas__edge canvas__edge-hit" d={path} onPointerDown={(event) => { event.stopPropagation(); onSelect({ type: 'edge', id: edge.id }); }} />
              <path className={`canvas__edge-line ${selection?.type === 'edge' && selection.id === edge.id ? 'canvas__edge-line--selected' : ''}`} d={path} />
            </g>
          ))}
          {tempPath ? <path className="canvas__edge-temp" d={tempPath} /> : null}
        </svg>

        {graph.nodes.map((node) => (
          <div
            key={node.id}
            className={`model-node model-node--${node.kind} ${selection?.type === 'node' && selection.id === node.id ? 'model-node--selected' : ''}`}
            style={{ transform: `translate(${node.x}px, ${node.y}px)` }}
            role="button"
            tabIndex={0}
            aria-label={`${NODE_LABELS[node.kind]} ${node.name}`}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.stopPropagation();
              onSelect({ type: 'node', id: node.id });
              onDragStart();
              const point = toModel(event.clientX, event.clientY);
              begin({ type: 'node', id: node.id, offsetX: point.x - node.x, offsetY: point.y - node.y }, event);
            }}
          >
            <div className="model-node__kind">{NODE_LABELS[node.kind]}</div>
            <div className="model-node__name">{node.name}</div>
            <div className="model-node__meta">{nodeSummary(node)}</div>
            {(() => {
              const state = live?.[node.id];
              if (!state) return null;
              return (
                <div className="model-node__live">
                  {state.queueCapacity !== null ? <span>оч. {state.queueLength}/{state.queueCapacity}</span> : null}
                  {state.servers ? <span className={state.busyServers ? 'model-node__live-busy' : undefined}>{state.busyServers}/{state.servers}</span> : null}
                </div>
              );
            })()}
            {node.kind !== 'source' ? <span className="port port--in" role="button" aria-label="Вход" onPointerUp={(event) => {
              event.stopPropagation();
              const current = interaction.current;
              if (current?.type === 'connect') onConnect(current.from, node.id);
              interaction.current = null;
              setConnection(null);
            }} /> : null}
            {node.kind !== 'sink' ? outputPorts(node).map((portIndex) => (
              <span
                key={portIndex}
                className="port port--out"
                style={{ top: (node.kind === 'gate' ? [24, 52] : [38])[portIndex] }}
                role="button"
                aria-label="Выход"
                onPointerDown={(event) => {
                  event.stopPropagation();
                  const point = toModel(event.clientX, event.clientY);
                  setConnection({ from: node.id, portIndex, ...point });
                  begin({ type: 'connect', from: node.id, portIndex }, event);
                }}
              />
            )) : null}
          </div>
        ))}
      </div>

      <div className="row" style={{ position: 'absolute', bottom: 12, left: 12, gap: 6 }}>
        <button className="button button--small" type="button" onClick={() => setView((state) => ({ ...state, zoom: Math.min(2.4, state.zoom * 1.15) }))}>+</button>
        <button className="button button--small" type="button" onClick={() => setView((state) => ({ ...state, zoom: Math.max(0.35, state.zoom / 1.15) }))}>−</button>
        <button className="button button--small" type="button" onClick={fit}>Fit</button>
        <span className="muted">{Math.round(view.zoom * 100)}%</span>
        {noteTool !== 'select' ? <span className="muted">Кликните на холсте, чтобы разместить: {NOTE_LABELS[noteTool]}</span> : null}
      </div>
    </div>
  );
}
