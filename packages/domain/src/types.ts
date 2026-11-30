export const NODE_KINDS = ['source', 'queue', 'service', 'gate', 'sink'] as const;

export type NodeKind = (typeof NODE_KINDS)[number];

export type Distribution =
  | { type: 'constant'; value: number }
  | { type: 'uniform'; min: number; max: number }
  | { type: 'exponential'; mean: number };

export interface GraphNode {
  id: string;
  kind: NodeKind;
  name: string;
  x: number;
  y: number;
  config: Record<string, unknown>;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
}

export interface SimulationModel {
  version: 1;
  name: string;
  horizon: number;
  seed: number;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface BlockDefinition {
  id: string;
  name: string;
  kind: NodeKind;
  category: string;
  defaults: Record<string, unknown>;
  inputs: number;
  outputs: number;
}

export interface SimulationOptions {
  horizon: number;
  seed?: number;
  maxEvents?: number;
}

export interface SimulationMetrics {
  generated: number;
  completed: number;
  dropped: number;
  avgWait: number;
  avgSystemTime: number;
  maxQueue: number;
  avgQueueLength: number;
  throughput: number;
  utilization: number;
  elapsed: number;
}

export interface SimulationEvent {
  id: number;
  time: number;
  entityId: string;
  nodeId: string;
  type: 'arrival' | 'queue-enter' | 'service-start' | 'service-end' | 'gate-pass' | 'gate-drop' | 'completed' | 'dropped';
  message: string;
}

export interface SimulationResult {
  modelName: string;
  options: Required<SimulationOptions>;
  truncated: boolean;
  metrics: SimulationMetrics;
  events: SimulationEvent[];
  nodeMetrics: Array<{
    nodeId: string;
    queueMax: number;
    queueAverage: number;
    utilization: number;
    busyTime: number;
  }>;
}
