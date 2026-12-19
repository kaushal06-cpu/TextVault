import { useRef, useState, type ReactNode } from 'react';

interface SplitPaneProps {
  left: ReactNode;
  right: ReactNode;
  initialPercent?: number;
  minPercent?: number;
  maxPercent?: number;
}

/** Accessible resizable horizontal split pane (stacks vertically on smaller viewports). */
export function SplitPane({
  left,
  right,
  initialPercent = 44,
  minPercent = 28,
  maxPercent = 72,
}: SplitPaneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [ratio, setRatio] = useState(initialPercent);
  const [dragging, setDragging] = useState(false);

  const updateFromClientX = (clientX: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setRatio(Math.min(maxPercent, Math.max(minPercent, pct)));
  };

  return (
    <div
      ref={containerRef}
      className="flex flex-col lg:flex-row gap-4 lg:gap-0 min-h-0"
    >
      <div
        className="min-w-0 lg:pr-2"
        style={{ flexBasis: `${ratio}%`, flexGrow: 0, flexShrink: 0 }}
      >
        {left}
      </div>

      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize panes"
        aria-valuemin={minPercent}
        aria-valuemax={maxPercent}
        aria-valuenow={Math.round(ratio)}
        tabIndex={0}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragging(true);
        }}
        onPointerMove={(e) => {
          if (!dragging) return;
          updateFromClientX(e.clientX);
        }}
        onPointerUp={(e) => {
          if (dragging) {
            e.currentTarget.releasePointerCapture(e.pointerId);
            setDragging(false);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') setRatio((r) => Math.max(minPercent, r - 3));
          if (e.key === 'ArrowRight') setRatio((r) => Math.min(maxPercent, r + 3));
        }}
        className={`hidden lg:flex w-3 shrink-0 cursor-col-resize items-center justify-center group focus:outline-none ${
          dragging ? 'select-none' : ''
        }`}
      >
        <span
          className={`w-px self-stretch my-1 rounded-full transition-colors duration-150 ${
            dragging ? 'w-[2px] bg-[var(--accent)]' : 'bg-[var(--border)] group-hover:w-[2px] group-hover:bg-[var(--accent)]'
          }`}
        />
      </div>

      <div className="min-w-0 flex-1 lg:pl-2">{right}</div>
    </div>
  );
}
