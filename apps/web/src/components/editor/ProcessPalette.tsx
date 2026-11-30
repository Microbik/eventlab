import { BUILT_IN_BLOCKS, type BlockDefinition } from '@eventlab/domain';

interface ProcessPaletteProps {
  onAdd: (block: BlockDefinition) => void;
  onCollapse: () => void;
}

export function ProcessPalette({ onAdd, onCollapse }: ProcessPaletteProps) {
  return (
    <section className="panel-section">
      <div className="panel-section__header">
        <span>Процессы</span>
        <button className="button button--small panel-section__collapse" type="button" aria-label="Свернуть панель процессов" title="Свернуть панель" onClick={onCollapse}>‹</button>
      </div>
      <div className="panel-section__body">
        {BUILT_IN_BLOCKS.map((block) => (
          <button
            key={block.id}
            type="button"
            className="block-button"
            title="Нажмите, чтобы добавить на холст, или перетащите"
            draggable
            onDragStart={(event) => {
              event.dataTransfer.setData('application/eventlab-block', block.id);
              event.dataTransfer.effectAllowed = 'move';
            }}
            onClick={() => onAdd(block)}
          >
            <strong>{block.name}</strong>
          </button>
        ))}
      </div>
    </section>
  );
}
