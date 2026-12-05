import type { Distribution, GraphNode, SimulationEvent, SimulationModel, SimulationOptions, SimulationResult } from './types.js';

interface ScheduledEvent {
  time: number;
  order: number;
  type: 'arrival' | 'service-end';
  nodeId: string;
  entityId: string;
  startedAt?: number;
}

interface Entity {
  id: string;
  createdAt: number;
  queuedAt?: number;
  wait: number;
}

interface ActiveService {
  entity: Entity;
  startedAt: number;
}

export interface LiveNodeState {
  nodeId: string;
  label: string;
  kind: GraphNode['kind'];
  queueLength: number;
  queueCapacity: number | null;
  busyServers: number;
  servers: number;
  queueMax: number;
  queueAverage: number;
  utilization: number;
  busyTime: number;
}

export interface LiveSeriesPoint {
  time: number;
  queueTotal: number;
  completed: number;
  dropped: number;
}

export interface LiveSnapshot {
  time: number;
  running: boolean;
  truncated: boolean;
  generated: number;
  completed: number;
  dropped: number;
  avgWait: number;
  avgSystemTime: number;
  maxQueue: number;
  avgQueueLength: number;
  throughput: number;
  utilization: number;
  queueAreaTotal: number;
  nodes: LiveNodeState[];
  series: LiveSeriesPoint[];
  events: SimulationEvent[];
}

export interface SimulationEngine {
  step(untilTime: number): void;
  finalize(untilTime: number): void;
  now(): number;
  finished(): boolean;
  snapshot(): LiveSnapshot;
}

class MinHeap {
  private readonly items: ScheduledEvent[] = [];

  get size(): number {
    return this.items.length;
  }

  peek(): ScheduledEvent | undefined {
    return this.items[0];
  }

  push(event: ScheduledEvent): void {
    this.items.push(event);
    let index = this.items.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.less(this.items[parent], this.items[index])) break;
      [this.items[parent], this.items[index]] = [this.items[index], this.items[parent]];
      index = parent;
    }
  }

  pop(): ScheduledEvent | undefined {
    if (!this.items.length) return undefined;
    const first = this.items[0];
    const last = this.items.pop();
    if (this.items.length && last) {
      this.items[0] = last;
      let index = 0;
      while (true) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        if (left < this.items.length && this.less(this.items[left], this.items[smallest])) smallest = left;
        if (right < this.items.length && this.less(this.items[right], this.items[smallest])) smallest = right;
        if (smallest === index) break;
        [this.items[index], this.items[smallest]] = [this.items[smallest], this.items[index]];
        index = smallest;
      }
    }
    return first;
  }

  private less(left: ScheduledEvent, right: ScheduledEvent): boolean {
    return left.time === right.time ? left.order < right.order : left.time < right.time;
  }
}

function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function sample(distribution: Distribution, random: () => number): number {
  if (distribution.type === 'constant') return distribution.value;
  if (distribution.type === 'uniform') return distribution.min + (distribution.max - distribution.min) * random();
  return -distribution.mean * Math.log(Math.max(1e-12, 1 - random()));
}

export interface EngineOptions {
  seed?: number;
  maxEvents?: number;
}

export function createEngine(model: SimulationModel, options: EngineOptions = {}): SimulationEngine {
  const seed = options.seed ?? model.seed;
  // Live engines run until explicitly stopped unless a limit is requested.
  const maxEvents = options.maxEvents ?? Infinity;
  if (Number.isNaN(maxEvents) || maxEvents < 0) throw new RangeError('maxEvents must be nonnegative');
  const random = createRandom(seed);
  const nodes = new Map<string, GraphNode>(model.nodes.map((node) => [node.id, node]));
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  for (const node of model.nodes) {
    outgoing.set(node.id, []);
    incoming.set(node.id, []);
  }
  for (const edge of model.edges) {
    outgoing.get(edge.from)?.push(edge.to);
    incoming.get(edge.to)?.push(edge.from);
  }

  const queues = new Map<string, Entity[]>(model.nodes.filter((node) => node.kind === 'queue').map((node) => [node.id, []]));
  const activeServices = new Map<string, ActiveService[]>(model.nodes.filter((node) => node.kind === 'service').map((node) => [node.id, []]));
  const queueArea = new Map<string, number>();
  const queueUpdatedAt = new Map<string, number>();
  const queueMaximum = new Map<string, number>();
  const busyTime = new Map<string, number>();
  const events = new MinHeap();
  const trace: SimulationEvent[] = [];
  const series: LiveSeriesPoint[] = [];
  let order = 0;
  let entityCounter = 0;
  let traceCounter = 0;
  let generated = 0;
  let completed = 0;
  let dropped = 0;
  let waitTotal = 0;
  let systemTimeTotal = 0;
  let processedEvents = 0;
  let truncated = false;
  let clock = 0;
  let nextSample = 0;
  let stopped = false;
  let finalized = false;

  const schedule = (event: Omit<ScheduledEvent, 'order'>): void => {
    events.push({ ...event, order: order++ });
  };

  const record = (time: number, entityId: string, nodeId: string, type: SimulationEvent['type'], message: string): void => {
    if (trace.length >= 400) trace.shift();
    trace.push({ id: ++traceCounter, time: Number(time.toFixed(4)), entityId, nodeId, type, message });
  };

  const updateQueueArea = (nodeId: string, time: number): void => {
    const length = queues.get(nodeId)?.length ?? 0;
    const last = queueUpdatedAt.get(nodeId) ?? 0;
    queueArea.set(nodeId, (queueArea.get(nodeId) ?? 0) + length * (time - last));
    queueUpdatedAt.set(nodeId, time);
  };

  const drop = (entity: Entity, nodeId: string, time: number, reason: string): void => {
    dropped += 1;
    record(time, entity.id, nodeId, 'dropped', reason);
  };

  const startService = (node: GraphNode, entity: Entity, time: number): void => {
    const duration = sample(node.config.duration as Distribution, random);
    if (!Number.isFinite(duration) || duration < 0) throw new RangeError('Service duration must be finite and nonnegative');
    activeServices.get(node.id)?.push({ entity, startedAt: time });
    schedule({ time: time + duration, type: 'service-end', nodeId: node.id, entityId: entity.id, startedAt: time });
    record(time, entity.id, node.id, 'service-start', `Обработка ${duration.toFixed(2)} ед.`);
  };

  const pumpService = (nodeId: string, time: number): void => {
    const node = nodes.get(nodeId);
    if (!node || node.kind !== 'service') return;
    const active = activeServices.get(nodeId) ?? [];
    const servers = Number(node.config.servers);
    while (active.length < servers) {
      const queueId = (incoming.get(nodeId) ?? []).find((candidate) => (queues.get(candidate)?.length ?? 0) > 0);
      if (!queueId) break;
      updateQueueArea(queueId, time);
      const entity = queues.get(queueId)?.shift();
      if (entity) {
        entity.wait += time - (entity.queuedAt ?? time);
        entity.queuedAt = undefined;
        startService(node, entity, time);
      }
    }
  };

  const routeToken = (entity: Entity, nodeId: string, time: number): void => {
    const node = nodes.get(nodeId);
    if (!node) {
      drop(entity, nodeId, time, 'Целевой блок не найден.');
      return;
    }

    if (node.kind === 'sink') {
      completed += 1;
      waitTotal += entity.wait;
      systemTimeTotal += time - entity.createdAt;
      record(time, entity.id, node.id, 'completed', 'Заявка обслужена.');
      return;
    }

    if (node.kind === 'queue') {
      updateQueueArea(nodeId, time);
      const queue = queues.get(nodeId) ?? [];
      const capacity = Number(node.config.capacity);
      if (queue.length >= capacity) {
        drop(entity, nodeId, time, `Очередь заполнена (${capacity}).`);
        return;
      }
      entity.queuedAt = time;
      queue.push(entity);
      queueMaximum.set(nodeId, Math.max(queueMaximum.get(nodeId) ?? 0, queue.length));
      record(time, entity.id, nodeId, 'queue-enter', `Позиция в очереди: ${queue.length}.`);
      for (const target of outgoing.get(nodeId) ?? []) pumpService(target, time);
      return;
    }

    if (node.kind === 'service') {
      const active = activeServices.get(nodeId) ?? [];
      if (active.length >= Number(node.config.servers)) {
        drop(entity, nodeId, time, 'Все процессы заняты, входной очереди нет.');
      } else {
        startService(node, entity, time);
      }
      return;
    }

    if (node.kind === 'gate') {
      const targets = outgoing.get(nodeId) ?? [];
      const useFirst = random() < Number(node.config.probability);
      const target = useFirst ? targets[0] : targets[1] ?? targets[0];
      if (!target) {
        drop(entity, nodeId, time, 'У ветвления нет выхода.');
        return;
      }
      record(time, entity.id, nodeId, useFirst ? 'gate-pass' : 'gate-drop', `Маршрут: ${target}.`);
      routeToken(entity, target, time);
      return;
    }

    drop(entity, nodeId, time, 'Источник не может быть промежуточным блоком.');
  };

  const processEvent = (event: ScheduledEvent): void => {
    processedEvents += 1;
    clock = event.time;
    if (event.type === 'arrival') {
      const sourceNode = nodes.get(event.nodeId);
      if (!sourceNode) return;
      const entity: Entity = { id: `E${++entityCounter}`, createdAt: event.time, wait: 0 };
      generated += 1;
      record(event.time, entity.id, event.nodeId, 'arrival', 'Новая заявка.');
      const target = outgoing.get(event.nodeId)?.[0];
      if (target) routeToken(entity, target, event.time);
      else drop(entity, event.nodeId, event.time, 'У источника нет выхода.');

      const interval = sample(sourceNode.config.interval as Distribution, random);
      if (!Number.isFinite(interval) || interval <= 0 || event.time + interval <= event.time) {
        throw new RangeError('Source interval must advance simulation time');
      }
      schedule({ time: event.time + interval, type: 'arrival', nodeId: event.nodeId, entityId: '' });
    } else {
      const node = nodes.get(event.nodeId);
      if (!node) return;
      const active = activeServices.get(event.nodeId) ?? [];
      const index = active.findIndex((item) => item.entity.id === event.entityId);
      if (index < 0) return;
      const [item] = active.splice(index, 1);
      busyTime.set(event.nodeId, (busyTime.get(event.nodeId) ?? 0) + event.time - item.startedAt);
      record(event.time, event.entityId, event.nodeId, 'service-end', 'Обработка завершена.');
      const target = outgoing.get(event.nodeId)?.[0];
      if (target) routeToken(item.entity, target, event.time);
      else drop(item.entity, event.nodeId, event.time, 'У блока обслуживания нет выхода.');
      pumpService(event.nodeId, event.time);
    }
  };

  const sampleSeries = (through: number, inclusive = true): void => {
    // Integer samples are right-continuous: events at the sample time come first.
    // Retain only the most recent samples without iterating over a long idle interval.
    const lastSample = inclusive ? Math.floor(through) : Math.ceil(through) - 1;
    if (lastSample - nextSample >= 1200) nextSample = lastSample - 1199;
    while (nextSample <= lastSample) {
      const queueTotal = [...queues.values()].reduce((total, queue) => total + queue.length, 0);
      series.push({ time: nextSample, queueTotal, completed, dropped });
      if (series.length > 1200) series.shift();
      nextSample += 1;
    }
  };

  const source = model.nodes.find((node) => node.kind === 'source');
  if (source) schedule({ time: 0, type: 'arrival', nodeId: source.id, entityId: '' });

  const serviceNodes = model.nodes.filter((node) => node.kind === 'service');

  return {
    step(untilTime: number) {
      if (stopped || finalized) return;
      if (!Number.isFinite(untilTime)) throw new RangeError('Step time must be finite');
      while (events.size > 0) {
        const next = events.peek();
        if (!next || next.time > untilTime) break;
        if (processedEvents >= maxEvents) {
          truncated = true;
          stopped = true;
          break;
        }
        sampleSeries(next.time, false);
        if (next.time > clock) clock = next.time;
        const event = events.pop();
        if (event) processEvent(event);
      }
      if (!stopped) clock = Math.max(clock, untilTime);
      sampleSeries(clock, !stopped || (events.peek()?.time ?? Infinity) > clock);
      if (events.size === 0) stopped = true;
    },
    finalize(untilTime: number) {
      if (finalized) return;
      if (!stopped) this.step(untilTime);
      finalized = true;
      stopped = true;
    },
    now() {
      return clock;
    },
    finished() {
      return stopped;
    },
    snapshot() {
      const elapsed = Math.max(clock, 1e-9);
      const currentBusy = (nodeId: string): number => (busyTime.get(nodeId) ?? 0) +
        (activeServices.get(nodeId) ?? []).reduce((total, item) => total + Math.max(0, clock - item.startedAt), 0);
      const currentArea = (nodeId: string): number => (queueArea.get(nodeId) ?? 0) +
        (queues.get(nodeId)?.length ?? 0) * Math.max(0, clock - (queueUpdatedAt.get(nodeId) ?? 0));
      const totalBusy = serviceNodes.reduce((total, node) => total + currentBusy(node.id), 0);
      const availableServerTime = serviceNodes.reduce((total, node) => total + Number(node.config.servers) * elapsed, 0);
      const queueAreaTotal = [...queues.keys()].reduce((total, nodeId) => total + currentArea(nodeId), 0);
      return {
        time: clock,
        running: !stopped,
        truncated,
        generated,
        completed,
        dropped,
        avgWait: completed ? waitTotal / completed : 0,
        avgSystemTime: completed ? systemTimeTotal / completed : 0,
        maxQueue: Math.max(0, ...queueMaximum.values()),
        avgQueueLength: queueAreaTotal / elapsed,
        throughput: completed / elapsed,
        utilization: availableServerTime ? Math.min(1, totalBusy / availableServerTime) : 0,
        queueAreaTotal,
        nodes: model.nodes.map((node) => {
          const busy = currentBusy(node.id);
          const capacity = node.kind === 'service' ? Number(node.config.servers) * elapsed : 0;
          const area = currentArea(node.id);
          return {
            nodeId: node.id,
            label: node.name,
            kind: node.kind,
            queueLength: queues.get(node.id)?.length ?? 0,
            queueCapacity: node.kind === 'queue' ? Number(node.config.capacity) : null,
            busyServers: activeServices.get(node.id)?.length ?? 0,
            servers: node.kind === 'service' ? Number(node.config.servers) : 0,
            queueMax: queueMaximum.get(node.id) ?? 0,
            queueAverage: area / elapsed,
            utilization: capacity ? Math.min(1, busy / capacity) : 0,
            busyTime: busy
          };
        }),
        series: [...series],
        events: [...trace]
      };
    }
  };
}

export function simulate(model: SimulationModel, options: SimulationOptions): SimulationResult {
  const settings: Required<SimulationOptions> = {
    horizon: options.horizon,
    seed: options.seed ?? model.seed,
    maxEvents: options.maxEvents ?? 1_000_000
  };
  const engine = createEngine(model, settings);
  engine.step(settings.horizon);
  engine.finalize(settings.horizon);
  const snapshot = engine.snapshot();

  return {
    modelName: model.name,
    options: settings,
    truncated: snapshot.truncated,
    metrics: {
      generated: snapshot.generated,
      completed: snapshot.completed,
      dropped: snapshot.dropped,
      avgWait: snapshot.avgWait,
      avgSystemTime: snapshot.avgSystemTime,
      maxQueue: snapshot.maxQueue,
      avgQueueLength: snapshot.avgQueueLength,
      throughput: snapshot.throughput,
      utilization: snapshot.utilization,
      elapsed: snapshot.time
    },
    events: snapshot.events,
    nodeMetrics: snapshot.nodes.map((node) => ({
      nodeId: node.nodeId,
      queueMax: node.queueMax,
      queueAverage: node.queueAverage,
      utilization: node.utilization,
      busyTime: node.busyTime
    }))
  };
}
