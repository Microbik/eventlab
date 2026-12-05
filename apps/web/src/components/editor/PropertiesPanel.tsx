import type { Distribution, GraphNode, SimulationModel } from '@eventlab/domain';
import { NODE_LABELS } from '@eventlab/domain';
import type { NoteItem } from '../../lib/api.js';
import { DistributionField } from './DistributionField.js';

const NOTE_FILLS = ['#ffffff', '#f2f2f2', '#e4e4e4', '#d4d4d4', '#111111'];

interface PropertiesPanelProps {
  graph: SimulationModel;
  node: GraphNode | null;
  note: NoteItem | null;
  onNodeChange: (patch: Partial<GraphNode>) => void;
  onNodeConfigChange: (patch: Record<string, unknown>) => void;
  onNodeDelete: () => void;
  onModelChange: (patch: Partial<SimulationModel>) => void;
  onNoteChange: (patch: Partial<NoteItem>) => void;
  onNoteDelete: () => void;
}

function NumberField({ label, value, onChange, step = 1, min = 0 }: { label: string; value: number; onChange: (value: number) => void; step?: number; min?: number }) {
  return (
    <label>
      <span className="label">{label}</span>
      <input
        className="input"
        type="number"
        value={Number.isFinite(value) ? value : ''}
        step={step}
        min={min}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (Number.isFinite(next)) onChange(next);
        }}
      />
    </label>
  );
}

export function PropertiesPanel(props: PropertiesPanelProps) {
  const { graph, node, note, onNodeChange, onNodeConfigChange, onNodeDelete, onModelChange, onNoteChange, onNoteDelete } = props;
  const title = node ? `Процесс: ${NODE_LABELS[node.kind]}` : note ? 'Аннотация' : 'Свойства модели';

  return (
    <section className="panel-section">
      <div className="panel-section__header">{title}</div>
      <div className="panel-section__body">
        {node ? (
          <>
            <label>
              <span className="label">Название</span>
              <input className="input" value={node.name} onChange={(event) => onNodeChange({ name: event.target.value })} />
            </label>
            <label>
              <span className="label">ID</span>
              <input className="input mono" value={node.id} readOnly />
            </label>
            {node.kind === 'source' ? (
              <DistributionField label="Интервал поступления" value={node.config.interval as Distribution} onChange={(interval) => onNodeConfigChange({ interval })} />
            ) : null}
            {node.kind === 'queue' ? (
              <NumberField label="Ёмкость очереди" value={Number(node.config.capacity)} onChange={(capacity) => onNodeConfigChange({ capacity: Math.max(1, Math.round(capacity)) })} />
            ) : null}
            {node.kind === 'service' ? (
              <>
                <NumberField label="Параллельных процессов" value={Number(node.config.servers)} onChange={(servers) => onNodeConfigChange({ servers: Math.max(1, Math.round(servers)) })} />
                <DistributionField label="Длительность обработки" value={node.config.duration as Distribution} onChange={(duration) => onNodeConfigChange({ duration })} />
              </>
            ) : null}
            {node.kind === 'gate' ? (
              <NumberField label="Вероятность первого выхода" value={Number(node.config.probability)} step={0.05} min={0} onChange={(probability) => onNodeConfigChange({ probability: Math.min(1, Math.max(0, probability)) })} />
            ) : null}
            <div className="row">
              <NumberField label="X" value={node.x} onChange={(x) => onNodeChange({ x: Math.round(x) })} />
              <NumberField label="Y" value={node.y} onChange={(y) => onNodeChange({ y: Math.round(y) })} />
            </div>
            <button className="button button--danger" type="button" onClick={onNodeDelete}>Удалить процесс</button>
          </>
        ) : note ? (
          <>
            <label>
              <span className="label">Текст</span>
              <textarea className="input" rows={4} value={note.content} onChange={(event) => onNoteChange({ content: event.target.value })} />
            </label>
            <div>
              <span className="label">Цвет</span>
              <div className="row">
                {NOTE_FILLS.map((fill) => (
                  <button
                    key={fill}
                    type="button"
                    className={`swatch ${note.fill === fill ? 'swatch--active' : ''}`}
                    style={{ background: fill }}
                    aria-label={`Цвет ${fill}`}
                    aria-pressed={note.fill === fill}
                    onClick={() => onNoteChange({ fill })}
                  />
                ))}
              </div>
            </div>
            <div className="row">
              <NumberField label="Ширина" value={note.width} min={120} onChange={(width) => onNoteChange({ width: Math.max(120, Math.round(width)) })} />
              <NumberField label="Высота" value={note.height} min={60} onChange={(height) => onNoteChange({ height: Math.max(60, Math.round(height)) })} />
            </div>
            <div className="row">
              <button className="button button--small" type="button" onClick={() => onNoteChange({ zIndex: note.zIndex + 1 })}>Выше</button>
              <button className="button button--small" type="button" disabled={note.zIndex <= 0} onClick={() => onNoteChange({ zIndex: Math.max(0, note.zIndex - 1) })}>Ниже</button>
            </div>
            <button className="button button--danger" type="button" onClick={onNoteDelete}>Удалить аннотацию</button>
          </>
        ) : (
          <>
            <label>
              <span className="label">Название модели</span>
              <input className="input" value={graph.name} onChange={(event) => onModelChange({ name: event.target.value })} />
            </label>
            <NumberField label="Горизонт моделирования" value={graph.horizon} onChange={(horizon) => onModelChange({ horizon: Math.max(1, horizon) })} />
            <NumberField label="Seed" value={graph.seed} onChange={(seed) => onModelChange({ seed: Math.round(seed) })} />
            <p className="muted">Кликните по процессу на холсте, чтобы задать его название и параметры. Соединяйте правый порт одного процесса с левым портом другого.</p>
          </>
        )}
      </div>
    </section>
  );
}
