import type { BlockDefinition, NodeKind } from './types.js';

export const NODE_LABELS: Record<NodeKind, string> = {
  source: 'Источник',
  queue: 'Очередь',
  service: 'Процесс',
  gate: 'Ветвление',
  sink: 'Завершение'
};

export const BUILT_IN_BLOCKS: BlockDefinition[] = [
  {
    id: 'source',
    name: 'Источник',
    kind: 'source',
    category: 'Поток',
    defaults: { interval: { type: 'exponential', mean: 4 } },
    inputs: 0,
    outputs: 1  },
  {
    id: 'queue',
    name: 'Очередь',
    kind: 'queue',
    category: 'Буфер',
    defaults: { capacity: 20 },
    inputs: 1,
    outputs: 1  },
  {
    id: 'service',
    name: 'Процесс',
    kind: 'service',
    category: 'Обработка',
    defaults: { servers: 1, duration: { type: 'constant', value: 3 } },
    inputs: 1,
    outputs: 1  },
  {
    id: 'gate',
    name: 'Ветвление',
    kind: 'gate',
    category: 'Логика',
    defaults: { probability: 0.7 },
    inputs: 1,
    outputs: 2  },
  {
    id: 'sink',
    name: 'Завершение',
    kind: 'sink',
    category: 'Поток',
    defaults: {},
    inputs: 1,
    outputs: 0  }
];
