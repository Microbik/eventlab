import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import type { LiveNodeState, LiveSnapshot, SimulationModel } from '@eventlab/domain';
import { createEngine } from '@eventlab/domain';
import { api } from '../../lib/api.js';

export interface RuntimeHandle {
  start: () => void;
  pause: () => void;
  reset: () => void;
}

interface RuntimeWindowProps {
  projectId: string;
  graph: SimulationModel;
  speed: number;
  horizon: string;
  onClose: () => void;
  onLive: (nodes: LiveNodeState[] | null) => void;
  onRunningChange?: (running: boolean) => void;
  ref?: Ref<RuntimeHandle>;
}

function fmt(value: number): string {
  if (Math.abs(value) >= 10) return String(Math.round(value));
  if (Math.abs(value) >= 1) return value.toFixed(1);
  return value.toFixed(2);
}

interface AxisChartProps {
  points: Array<{ time: number; value: number }>;
  yCaption: string;
}

function AxisChart({ points, yCaption }: AxisChartProps) {
  const width = 340;
  const height = 150;
  const left = 40;
  const right = 10;
  const top = 12;
  const bottom = 26;
  const plotW = width - left - right;
  const plotH = height - top - bottom;

  if (points.length < 2) {
    return <p className="muted runtime__note">Недостаточно данных для графика.</p>;
  }

  const tMin = points[0].time;
  const tMax = Math.max(points[points.length - 1].time, tMin + 1e-6);
  const vMax = Math.max(1e-6, ...points.map((point) => point.value));
  const x = (time: number) => left + ((time - tMin) / (tMax - tMin)) * plotW;
  const y = (value: number) => top + plotH - (value / vMax) * plotH;

  const path = points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${x(point.time).toFixed(1)} ${y(point.value).toFixed(1)}`).join(' ');
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ratio * vMax);
  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => tMin + ratio * (tMax - tMin));

  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`График: ${yCaption} по времени`}>
      <line className="runtime__axis" x1={left} y1={top} x2={left} y2={top + plotH} />
      <line className="runtime__axis" x1={left} y1={top + plotH} x2={left + plotW} y2={top + plotH} />
      {yTicks.map((tick) => (
        <g key={`y${tick}`}>
          <line className="runtime__tick" x1={left - 4} y1={y(tick)} x2={left} y2={y(tick)} />
          <text className="runtime__tick-label" x={left - 6} y={y(tick) + 3} textAnchor="end">{fmt(tick)}</text>
          <line className="runtime__grid" x1={left} y1={y(tick)} x2={left + plotW} y2={y(tick)} />
        </g>
      ))}
      {xTicks.map((tick) => (
        <g key={`x${tick}`}>
          <line className="runtime__tick" x1={x(tick)} y1={top + plotH} x2={x(tick)} y2={top + plotH + 4} />
          <text className="runtime__tick-label" x={x(tick)} y={top + plotH + 14} textAnchor="middle">{fmt(tick)}</text>
        </g>
      ))}
      <path d={path} />
      <text className="runtime__axis-caption" x={left} y={top - 3}>{yCaption}</text>
      <text className="runtime__axis-caption" x={left + plotW} y={height - 2} textAnchor="end">t, сек — время моделирования</text>
    </svg>
  );
}

export function RuntimeWindow({ projectId, graph, speed, horizon, onClose, onLive, onRunningChange, ref }: RuntimeWindowProps) {
  const engineRef = useRef<ReturnType<typeof createEngine> | null>(null);
  const clockRef = useRef(0);
  const frameRef = useRef(0);
  const lastTickRef = useRef(0);
  const startedAtRef = useRef<number | null>(null);
  const [running, setRunning] = useState(false);
  const [snapshot, setSnapshot] = useState<LiveSnapshot | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const horizonRef = useRef(horizon);
  horizonRef.current = horizon;

  const refresh = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const next = engine.snapshot();
    setSnapshot(next);
    onLive(next.nodes);
  }, [onLive]);

  const loop = useCallback((tick: number) => {
    const engine = engineRef.current;
    if (!engine) return;
    const delta = lastTickRef.current ? (tick - lastTickRef.current) / 1000 : 0;
    lastTickRef.current = tick;
    const limit = horizonRef.current ? Number(horizonRef.current) : Infinity;
    clockRef.current = Math.min(clockRef.current + delta * speedRef.current, limit);
    try {
      engine.step(clockRef.current);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Ошибка моделирования');
      setRunning(false);
      return;
    }
    refresh();
    if (engine.finished() || clockRef.current >= limit) {
      engine.finalize(clockRef.current);
      refresh();
      setRunning(false);
      return;
    }
    frameRef.current = requestAnimationFrame(loop);
  }, [refresh]);

  useEffect(() => {
    if (!running) return;
    lastTickRef.current = 0;
    frameRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frameRef.current);
  }, [running, loop]);

  useEffect(() => () => onLive(null), [onLive]);

  useEffect(() => {
    onRunningChange?.(running);
  }, [running, onRunningChange]);

  const start = useCallback(() => {
    if (engineRef.current?.finished() || !engineRef.current) {
      engineRef.current = createEngine(graph, { seed: graph.seed });
      clockRef.current = 0;
      startedAtRef.current = performance.now();
    }
    if (startedAtRef.current === null) startedAtRef.current = performance.now();
    setSaved(null);
    setError(null);
    setRunning(true);
  }, [graph]);

  const pause = useCallback(() => setRunning(false), []);

  const reset = useCallback(() => {
    setRunning(false);
    engineRef.current = createEngine(graph, { seed: graph.seed });
    clockRef.current = 0;
    startedAtRef.current = null;
    setError(null);
    setSaved(null);
    refresh();
  }, [graph, refresh]);

  useImperativeHandle(ref, () => ({ start, pause, reset }), [start, pause, reset]);

  async function saveRun() {
    const engine = engineRef.current;
    if (!engine || !snapshot) return;
    const final = engine.snapshot();
    try {
      await api.saveRun(projectId, {
        metrics: {
          generated: final.generated,
          completed: final.completed,
          dropped: final.dropped,
          avgWait: final.avgWait,
          avgSystemTime: final.avgSystemTime,
          maxQueue: final.maxQueue,
          avgQueueLength: final.avgQueueLength,
          throughput: final.throughput,
          utilization: final.utilization,
          elapsed: final.time
        },
        events: final.events,
        nodeMetrics: final.nodes.map((node) => ({
          nodeId: node.nodeId,
          queueMax: node.queueMax,
          queueAverage: node.queueAverage,
          utilization: node.utilization,
          busyTime: node.busyTime
        })),
        durationMs: Math.round(startedAtRef.current === null ? 0 : performance.now() - startedAtRef.current)
      });
      setError(null);
      setSaved('Прогон сохранён в историю.');
    } catch (cause) {
      setSaved(null);
      setError(cause instanceof Error ? cause.message : 'Не удалось сохранить прогон');
    }
  }

  const series = snapshot?.series ?? [];
  const queueSeries = series.map((point) => ({ time: point.time, value: point.queueTotal }));
  const completedSeries = series.map((point) => ({ time: point.time, value: point.completed }));

  return (
    <aside className="runtime" aria-label="Окно прогона модели">
      <header className="runtime__header">
        <strong>Прогон модели</strong>
        <span className="muted">t = {(snapshot?.time ?? 0).toFixed(1)}</span>
        <span className="spacer" />
        <button className="button button--ghost button--small" type="button" onClick={saveRun} disabled={!snapshot}>Сохранить прогон</button>
        <button className="button button--ghost button--small" type="button" onClick={onClose}>Закрыть</button>
      </header>

      {saved ? <p className="muted runtime__note">{saved}</p> : null}
      {error ? <p className="error-text runtime__note" role="alert">{error}</p> : null}

      <div className="runtime__metrics">
        <div><strong>{snapshot?.generated ?? 0}</strong><span>создано</span></div>
        <div><strong>{snapshot?.completed ?? 0}</strong><span>обработано</span></div>
        <div><strong>{snapshot?.dropped ?? 0}</strong><span>отказов</span></div>
        <div><strong>{(snapshot?.avgWait ?? 0).toFixed(2)}</strong><span>ср. ожидание</span></div>
        <div><strong>{(snapshot?.avgQueueLength ?? 0).toFixed(2)}</strong><span>ср. очередь</span></div>
        <div><strong>{((snapshot?.utilization ?? 0) * 100).toFixed(0)}%</strong><span>загрузка</span></div>
      </div>

      <div className="runtime__charts">
        <div className="runtime__chart">
          <span className="muted">Длина очереди</span>
          <AxisChart points={queueSeries} yCaption="очередь, шт" />
        </div>
        <div className="runtime__chart">
          <span className="muted">Обработано</span>
          <AxisChart points={completedSeries} yCaption="обработано, шт" />
        </div>
      </div>

      <table className="runtime__table">
        <thead>
          <tr><th>Блок</th><th>Очередь</th><th>Процессы</th><th>Загрузка</th></tr>
        </thead>
        <tbody>
          {(snapshot?.nodes ?? []).map((node) => (
            <tr key={node.nodeId}>
              <td>{node.label}</td>
              <td>{node.queueCapacity === null ? '—' : `${node.queueLength}/${node.queueCapacity}`}</td>
              <td>{node.servers ? `${node.busyServers}/${node.servers}` : '—'}</td>
              <td>{node.servers ? `${(node.utilization * 100).toFixed(0)}%` : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="runtime__log" aria-label="Журнал событий">
        {(snapshot?.events ?? []).slice(-14).reverse().map((event) => (
          <div key={event.id}><span className="muted">{event.time.toFixed(2)}</span> {event.entityId || '—'} · {event.message}</div>
        ))}
      </div>
    </aside>
  );
}
