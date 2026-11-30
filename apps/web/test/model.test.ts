import { describe, expect, it } from 'vitest';
import { BUILT_IN_BLOCKS, createDefaultModel } from '@eventlab/domain';
import { addBlockNode, addEdge, canConnect, removeEdge, removeNode } from '../src/lib/model.js';

describe('model helpers', () => {
  it('prevents impossible connections', () => {
    const model = createDefaultModel();
    expect(canConnect(model, 'done', 'queue')).toContain('завершения');
    expect(canConnect(model, 'queue', 'arrivals')).toContain('Источник');
    expect(canConnect(model, 'queue', 'checkout')).toContain('уже существует');
  });

  it('adds a gate branch and removes nodes with connected edges', () => {
    const gate = BUILT_IN_BLOCKS.find((block) => block.kind === 'gate')!;
    const withGate = addBlockNode(createDefaultModel(), gate, { x: 700, y: 320 });
    const gateId = withGate.nodes.at(-1)!.id;
    const branched = addEdge(removeEdge(withGate, 'checkout__done'), 'checkout', gateId);
    const connected = addEdge(branched, gateId, 'done');
    expect(connected.edges).toHaveLength(4);

    const removed = removeNode(connected, gateId);
    expect(removed.nodes.some((node) => node.id === gateId)).toBe(false);
    expect(removed.edges.some((edge) => edge.from === gateId || edge.to === gateId)).toBe(false);
  });
});
