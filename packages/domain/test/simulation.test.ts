import { describe, expect, it } from 'vitest';
import { createEngine, simulate, type SimulationModel } from '../src/index.js';

function deterministicModel(capacity = 20): SimulationModel {
  return {
    version: 1,
    name: 'Deterministic',
    horizon: 12,
    seed: 42,
    nodes: [
      { id: 'source', kind: 'source', name: 'Source', x: 0, y: 0, config: { interval: { type: 'constant', value: 5 } } },
      { id: 'queue', kind: 'queue', name: 'Queue', x: 0, y: 0, config: { capacity } },
      { id: 'service', kind: 'service', name: 'Service', x: 0, y: 0, config: { servers: 1, duration: { type: 'constant', value: 2 } } },
      { id: 'sink', kind: 'sink', name: 'Sink', x: 0, y: 0, config: {} }
    ],
    edges: [
      { id: 'a', from: 'source', to: 'queue' },
      { id: 'b', from: 'queue', to: 'service' },
      { id: 'c', from: 'service', to: 'sink' }
    ]
  };
}

describe('discrete-event simulation', () => {
  it('calculates deterministic completion metrics', () => {
    const result = simulate(deterministicModel(), { horizon: 12 });
    expect(result.metrics.generated).toBe(3);
    expect(result.metrics.completed).toBe(3);
    expect(result.metrics.dropped).toBe(0);
    expect(result.metrics.avgWait).toBe(0);
    expect(result.metrics.avgSystemTime).toBe(2);
    expect(result.metrics.utilization).toBeCloseTo(0.5);
    expect(result.metrics.throughput).toBeCloseTo(0.25);
  });

  it('tracks a bounded queue and dropped entities', () => {
    const model = deterministicModel(2);
    model.nodes[0].config.interval = { type: 'constant', value: 1 };
    model.nodes[2].config.duration = { type: 'constant', value: 5 };
    const result = simulate(model, { horizon: 12 });
    expect(result.metrics.generated).toBe(13);
    expect(result.metrics.completed).toBe(2);
    expect(result.metrics.dropped).toBe(8);
    expect(result.metrics.maxQueue).toBe(2);
    expect(result.nodeMetrics.find((item) => item.nodeId === 'queue')?.queueAverage).toBeGreaterThan(0);
  });

  it('includes ongoing queue and service time in live snapshots without double counting', () => {
    const model = deterministicModel();
    model.nodes[0].config.interval = { type: 'constant', value: 1 };
    model.nodes[2].config.duration = { type: 'constant', value: 10 };
    const engine = createEngine(model);
    engine.step(3);
    const snapshot = engine.snapshot();
    expect(snapshot.queueAreaTotal).toBe(3);
    expect(snapshot.avgQueueLength).toBe(1);
    expect(snapshot.utilization).toBe(1);
    expect(snapshot.nodes.find((node) => node.nodeId === 'queue')?.queueAverage).toBe(1);
    expect(snapshot.nodes.find((node) => node.nodeId === 'service')?.busyTime).toBe(3);
    expect(engine.snapshot()).toEqual(snapshot);
    engine.step(4);
    expect(engine.snapshot().queueAreaTotal).toBe(6);
    engine.finalize(4);
    expect(engine.snapshot().queueAreaTotal).toBe(6);
    expect(engine.snapshot().nodes.find((node) => node.nodeId === 'service')?.busyTime).toBe(4);
  });

  it('samples history after all events at each timestamp, independent of step size', () => {
    const model = deterministicModel();
    model.nodes[0].config.interval = { type: 'constant', value: 1 };
    model.nodes[2].config.duration = { type: 'constant', value: 2 };
    const large = createEngine(model);
    const small = createEngine(model);
    large.step(4);
    for (let time = 0; time <= 4; time++) small.step(time);
    expect(large.snapshot().series).toEqual(small.snapshot().series);
    expect(large.snapshot().series).toEqual([
      { time: 0, queueTotal: 0, completed: 0, dropped: 0 },
      { time: 1, queueTotal: 1, completed: 0, dropped: 0 },
      { time: 2, queueTotal: 1, completed: 1, dropped: 0 },
      { time: 3, queueTotal: 2, completed: 1, dropped: 0 },
      { time: 4, queueTotal: 2, completed: 2, dropped: 0 }
    ]);
  });

  it('limits processed events rather than scheduled events and stops at the cutoff', () => {
    const engine = createEngine(deterministicModel(), { maxEvents: 2 });
    engine.step(1);
    expect(engine.snapshot()).toMatchObject({ time: 1, running: true, truncated: false, generated: 1 });
    engine.step(2);
    expect(engine.snapshot()).toMatchObject({ time: 2, running: true, truncated: false, completed: 1 });
    engine.step(20);
    expect(engine.snapshot()).toMatchObject({ time: 2, running: false, truncated: true, generated: 1, completed: 1 });
    engine.finalize(20);
    expect(engine.snapshot().time).toBe(2);
    const result = simulate(deterministicModel(), { horizon: 20, maxEvents: 2 });
    expect(result.metrics.elapsed).toBe(2);
    expect(result.metrics.throughput).toBe(0.5);
    expect(result.truncated).toBe(true);
  });

  it('rejects non-advancing source intervals and non-finite step times', () => {
    const model = deterministicModel();
    model.nodes[0].config.interval = { type: 'constant', value: 0 };
    expect(() => createEngine(model).step(1)).toThrow('Source interval');
    expect(() => createEngine(deterministicModel()).step(Infinity)).toThrow('Step time');
  });

  it('allows an unlimited live run beyond the batch default event limit', () => {
    const model = deterministicModel();
    model.nodes[0].config.interval = { type: 'constant', value: 1 };
    model.edges[0].to = 'sink';
    const engine = createEngine(model);
    engine.step(1_000_000);
    expect(engine.snapshot()).toMatchObject({ time: 1_000_000, running: true, truncated: false, generated: 1_000_001 });
    expect(engine.snapshot().series).toHaveLength(1200);
  });

  it('preserves creation time and sums only completed entities’ queue waits across services', () => {
    const model = deterministicModel();
    model.nodes[0].config.interval = { type: 'constant', value: 1 };
    model.nodes[2].config.duration = { type: 'constant', value: 2 };
    model.nodes.splice(3, 0,
      { id: 'queue2', kind: 'queue', name: 'Queue 2', x: 0, y: 0, config: { capacity: 20 } },
      { id: 'service2', kind: 'service', name: 'Service 2', x: 0, y: 0, config: { servers: 1, duration: { type: 'constant', value: 3 } } }
    );
    model.edges[2].to = 'queue2';
    model.edges.push({ id: 'd', from: 'queue2', to: 'service2' }, { id: 'e', from: 'service2', to: 'sink' });
    const engine = createEngine(model);
    engine.step(7);
    expect(engine.snapshot()).toMatchObject({ completed: 1, avgWait: 0, avgSystemTime: 5 });
    engine.step(8);
    expect(engine.snapshot()).toMatchObject({ completed: 2, avgWait: 1, avgSystemTime: 6 });
  });

  it('treats a service without an exit as a drop', () => {
    const model = deterministicModel();
    model.edges.pop();
    const result = simulate(model, { horizon: 3 });
    expect(result.metrics).toMatchObject({ generated: 1, completed: 0, dropped: 1 });
  });

  it('is reproducible for the same seed', () => {
    const model = deterministicModel();
    model.nodes[0].config.interval = { type: 'exponential', mean: 2 };
    const first = simulate(model, { horizon: 50, seed: 123 });
    const second = simulate(model, { horizon: 50, seed: 123 });
    expect(second).toEqual(first);
  });
});
