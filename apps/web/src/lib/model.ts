import type { BlockDefinition, GraphEdge, GraphNode, SimulationModel } from '@eventlab/domain';

export function uniqueNodeId(graph: SimulationModel, kind: string): string {
  const base = kind;
  let index = 1;
  const ids = new Set(graph.nodes.map((node) => node.id));
  while (ids.has(`${base}${index}`)) index += 1;
  return `${base}${index}`;
}

export function addBlockNode(graph: SimulationModel, block: BlockDefinition, position: { x: number; y: number }): SimulationModel {
  const node: GraphNode = {
    id: uniqueNodeId(graph, block.kind),
    kind: block.kind,
    name: block.name,
    x: Math.round(position.x),
    y: Math.round(position.y),
    config: structuredClone(block.defaults)
  };
  return { ...graph, nodes: [...graph.nodes, node] };
}

export function updateNode(graph: SimulationModel, id: string, patch: Partial<GraphNode>): SimulationModel {
  return { ...graph, nodes: graph.nodes.map((node) => (node.id === id ? { ...node, ...patch } : node)) };
}

export function updateNodeConfig(graph: SimulationModel, id: string, patch: Record<string, unknown>): SimulationModel {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => (node.id === id ? { ...node, config: { ...node.config, ...patch } } : node))
  };
}

export function removeNode(graph: SimulationModel, id: string): SimulationModel {
  return {
    ...graph,
    nodes: graph.nodes.filter((node) => node.id !== id),
    edges: graph.edges.filter((edge) => edge.from !== id && edge.to !== id)
  };
}

export function canConnect(graph: SimulationModel, from: string, to: string): string | null {
  if (from === to) return 'Нельзя соединить блок сам с собой.';
  const source = graph.nodes.find((node) => node.id === from);
  const target = graph.nodes.find((node) => node.id === to);
  if (!source || !target) return 'Блок не найден.';
  if (source.kind === 'sink') return 'Блок завершения не имеет выхода.';
  if (target.kind === 'source') return 'Источник не может иметь вход.';
  if (graph.edges.some((edge) => edge.from === from && edge.to === to)) return 'Связь уже существует.';
  if (source.kind !== 'gate' && graph.edges.some((edge) => edge.from === from)) return 'У этого блока уже есть выход.';
  return null;
}

export function addEdge(graph: SimulationModel, from: string, to: string): SimulationModel {
  const error = canConnect(graph, from, to);
  if (error) throw new Error(error);
  const edge: GraphEdge = { id: `${from}__${to}`, from, to };
  return { ...graph, edges: [...graph.edges, edge] };
}

export function removeEdge(graph: SimulationModel, id: string): SimulationModel {
  return { ...graph, edges: graph.edges.filter((edge) => edge.id !== id) };
}

export function outputPorts(node: GraphNode): number[] {
  return node.kind === 'gate' ? [0, 1] : [0];
}

export function nodePort(node: GraphNode, portIndex: number, side: 'in' | 'out') {
  const width = 210;
  const yOffsets = node.kind === 'gate' ? [30, 58] : [44];
  return {
    x: side === 'out' ? node.x + width : node.x,
    y: node.y + (yOffsets[portIndex] ?? yOffsets[0])
  };
}
