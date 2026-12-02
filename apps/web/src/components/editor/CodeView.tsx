import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type UIEvent } from 'react';

interface CodeViewProps {
  code: string;
  errors: string[];
  onChange: (code: string) => void;
  onApply: (code: string) => boolean;
}

const CODE_MIN_WIDTH = 280;
const TOKEN_RE = /("[^"]*"|@\w+|\b(?:model|source|queue|service|sink|branch)\b|-?\d+(?:\.\d+)?)/g;

function highlight(code: string): ReactNode[] {
  return code.split(TOKEN_RE).map((part, index) => {
    if (index % 2 === 0) return part;
    const tokenClass = part.startsWith('"') ? 'tok-str' : /^-?\d/.test(part) ? 'tok-num' : 'tok-kw';
    return <span key={index} className={tokenClass}>{part}</span>;
  });
}

export function CodeView({ code, errors, onChange, onApply }: CodeViewProps) {
  const areaRef = useRef<HTMLDivElement>(null);
  const highlightRef = useRef<HTMLPreElement>(null);
  const [width, setWidth] = useState<number | null>(null);

  function startResize(event: ReactPointerEvent) {
    event.preventDefault();
    const area = areaRef.current;
    const pane = area?.querySelector('.code-area__pane');
    if (!area || !pane) return;
    const startX = event.clientX;
    const startWidth = pane.getBoundingClientRect().width;
    const maxWidth = area.getBoundingClientRect().width - 6;

    const onMove = (move: PointerEvent) => {
      const next = Math.min(Math.max(startWidth + move.clientX - startX, CODE_MIN_WIDTH), maxWidth);
      setWidth(next);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function syncScroll(event: UIEvent<HTMLTextAreaElement>) {
    const pre = highlightRef.current;
    if (!pre) return;
    pre.scrollTop = event.currentTarget.scrollTop;
    pre.scrollLeft = event.currentTarget.scrollLeft;
  }

  return (
    <div className="code-view">
      <div className="row">
        <button className="button button--primary" type="button" onClick={() => onApply(code)}>Применить к модели</button>
        <button className="button button--soft" type="button" onClick={() => void navigator.clipboard?.writeText(code)}>Копировать</button>
        <button
          className="button button--soft"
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
        <div className="code-area__pane" style={width !== null ? { width: `${width}px` } : undefined}>
          <pre className="code-highlight" ref={highlightRef} aria-hidden="true">{highlight(code)}</pre>
          <textarea
            className="code-editor"
            value={code}
            spellCheck={false}
            aria-label="Код модели"
            onChange={(event) => onChange(event.target.value)}
            onScroll={syncScroll}
          />
        </div>
        <div
          className="code-area__grip"
          role="separator"
          aria-orientation="vertical"
          title="Перетащите, чтобы изменить ширину поля."
          onPointerDown={startResize}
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
