import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

interface CodeViewProps {
  code: string;
  errors: string[];
  onChange: (code: string) => void;
  onApply: (code: string) => boolean;
}

const CODE_WIDTH_KEY = 'eventlab:code-width';
const CODE_MIN_WIDTH = 280;

function readCodeWidth(): number | null {
  const stored = Number(window.localStorage.getItem(CODE_WIDTH_KEY));
  return Number.isFinite(stored) && stored >= CODE_MIN_WIDTH ? stored : null;
}

export function CodeView({ code, errors, onChange, onApply }: CodeViewProps) {
  const areaRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(readCodeWidth);

  function startResize(event: ReactPointerEvent) {
    event.preventDefault();
    const area = areaRef.current;
    const editor = area?.querySelector('.code-editor');
    if (!area || !editor) return;
    const startX = event.clientX;
    const startWidth = editor.getBoundingClientRect().width;
    const maxWidth = area.getBoundingClientRect().width - 6;

    const onMove = (move: PointerEvent) => {
      const next = Math.min(Math.max(startWidth + move.clientX - startX, CODE_MIN_WIDTH), maxWidth);
      setWidth(next);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setWidth((current) => {
        if (current !== null) window.localStorage.setItem(CODE_WIDTH_KEY, String(Math.round(current)));
        return current;
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  return (
    <div className="code-view">
      <div className="row">
        <button className="button button--primary" type="button" onClick={() => onApply(code)}>Применить к модели</button>
        <button className="button" type="button" onClick={() => void navigator.clipboard?.writeText(code)}>Копировать</button>
        <button
          className="button"
          type="button"
          onClick={() => {
            const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = 'model.sim';
            link.click();
            URL.revokeObjectURL(url);
          }}
        >
          Скачать .sim
        </button>
        <span className="spacer" />
      </div>

      <div className="code-area" ref={areaRef}>
        <textarea
          className="code-editor"
          style={width !== null ? { width: `${width}px` } : undefined}
          value={code}
          spellCheck={false}
          aria-label="Код модели"
          onChange={(event) => onChange(event.target.value)}
        />
        <div
          className="code-area__grip"
          role="separator"
          aria-orientation="vertical"
          title="Перетащите, чтобы изменить ширину поля. Двойной клик — на всю ширину."
          onPointerDown={startResize}
          onDoubleClick={() => {
            setWidth(null);
            window.localStorage.removeItem(CODE_WIDTH_KEY);
          }}
        />
      </div>

      {errors.length ? (
        <div className="card">
          <strong>Ошибки разбора</strong>
          <ul>
            {errors.map((error) => <li key={error}>{error}</li>)}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
