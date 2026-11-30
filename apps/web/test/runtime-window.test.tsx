import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRef } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createEngine, type SimulationModel } from '@eventlab/domain';
import { RuntimeWindow, type RuntimeHandle } from '../src/components/editor/RuntimeWindow.js';
import { api } from '../src/lib/api.js';

vi.mock('../src/lib/api.js', () => ({ api: { saveRun: vi.fn() } }));

const graph: SimulationModel = {
  version: 1, name: 'Runtime test', horizon: 100, seed: 42,
  nodes: [
    { id: 'source', kind: 'source', name: 'Source', x: 0, y: 0, config: { interval: { type: 'constant', value: 1 } } },
    { id: 'queue', kind: 'queue', name: 'Queue', x: 0, y: 0, config: { capacity: 20 } },
    { id: 'service', kind: 'service', name: 'Service', x: 0, y: 0, config: { servers: 1, duration: { type: 'constant', value: 2 } } },
    { id: 'sink', kind: 'sink', name: 'Sink', x: 0, y: 0, config: {} }
  ],
  edges: [
    { id: 'a', from: 'source', to: 'queue' },
    { id: 'b', from: 'queue', to: 'service' },
    { id: 'c', from: 'service', to: 'sink' }
  ]
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('RuntimeWindow', () => {
  it('saves the current snapshot while the simulation continues running', async () => {
    const frames = new Map<number, FrameRequestCallback>();
    let frameId = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++frameId, callback);
      return frameId;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    let now = 100;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    let resolveSave!: (result: { ok: boolean }) => void;
    vi.mocked(api.saveRun).mockReturnValue(new Promise((resolve) => { resolveSave = resolve; }));
    const onLive = vi.fn();
    const runtimeRef = createRef<RuntimeHandle>();
    render(<RuntimeWindow ref={runtimeRef} projectId="project-1" graph={graph} speed={1} horizon="" onClose={vi.fn()} onLive={onLive} />);

    const runFrame = (timestamp: number) => {
      const next = frames.entries().next().value;
      expect(next).toBeDefined();
      const [id, callback] = next!;
      frames.delete(id);
      now = timestamp;
      act(() => callback(timestamp));
    };

    expect(screen.getByRole('button', { name: 'Сохранить прогон' })).toBeDisabled();
    act(() => runtimeRef.current!.start());
    runFrame(100);
    runFrame(3100);
    expect(screen.getByText('t = 3.0')).toBeInTheDocument();
    const expectedEngine = createEngine(graph, { seed: graph.seed });
    expectedEngine.step(3);
    const snapshot = expectedEngine.snapshot();
    expect(snapshot.running).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Сохранить прогон' }));
    expect(api.saveRun).toHaveBeenCalledOnce();
    expect(api.saveRun).toHaveBeenCalledWith('project-1', {
      metrics: {
        generated: snapshot.generated, completed: snapshot.completed, dropped: snapshot.dropped,
        avgWait: snapshot.avgWait, avgSystemTime: snapshot.avgSystemTime, maxQueue: snapshot.maxQueue,
        avgQueueLength: snapshot.avgQueueLength, throughput: snapshot.throughput,
        utilization: snapshot.utilization, elapsed: snapshot.time
      },
      events: snapshot.events,
      nodeMetrics: snapshot.nodes.map(({ nodeId, queueMax, queueAverage, utilization, busyTime }) => ({ nodeId, queueMax, queueAverage, utilization, busyTime })),
      durationMs: 3000
    });
    runFrame(5100);
    expect(screen.getByText('t = 5.0')).toBeInTheDocument();
    expect(onLive).toHaveBeenLastCalledWith(expect.any(Array));
    expect(onLive).not.toHaveBeenCalledWith(null);

    await act(async () => { resolveSave({ ok: true }); });
    expect(screen.getByText('Прогон сохранён в историю.')).toBeInTheDocument();
    runFrame(7100);
    expect(screen.getByText('t = 7.0')).toBeInTheDocument();
    expect(api.saveRun).toHaveBeenCalledOnce();
  });
});
