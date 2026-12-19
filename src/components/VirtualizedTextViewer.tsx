import { useMemo, useRef, useState } from 'react';
import { Search, WrapText } from 'lucide-react';
import type { OutputFormat } from '../types/vault';

interface VirtualizedTextViewerProps {
  text: string;
  format: OutputFormat;
  height?: number;
}

const LINE_HEIGHT = 21;
const OVERSCAN = 14;

function highlightLine(line: string, format: OutputFormat) {
  if (format === 'json') {
    const kv = line.match(/^(\s*)("[^"]+")(\s*:\s*)(.*)$/);
    if (kv) {
      const [, indent, key, colon, value] = kv;
      let valClass = 'text-[var(--text-muted)]';
      if (value.startsWith('"')) valClass = 'text-[var(--success)]';
      else if (/^-?\d/.test(value)) valClass = 'text-[var(--warn)]';
      else if (/^(true|false|null)/.test(value)) valClass = 'text-[var(--danger)]';
      return (
        <>
          {indent}
          <span className="text-[var(--accent-text)]">{key}</span>
          <span className="text-[var(--text-subtle)]">{colon}</span>
          <span className={valClass}>{value.length > 260 ? `${value.slice(0, 260)}…` : value}</span>
        </>
      );
    }
    return <span>{line.length > 260 ? `${line.slice(0, 260)}…` : line}</span>;
  }

  if (format === 'yaml') {
    const kv = line.match(/^(\s*-?\s*)([A-Za-z0-9_]+)(:\s*)(.*)$/);
    if (kv) {
      const [, indent, key, colon, val] = kv;
      return (
        <>
          {indent}
          <span className="text-[var(--accent-text)]">{key}</span>
          <span className="text-[var(--text-subtle)]">{colon}</span>
          <span className="text-[var(--success)]">{val.length > 260 ? `${val.slice(0, 260)}…` : val}</span>
        </>
      );
    }
  }

  if (format === 'markdown') {
    if (line.startsWith('#')) {
      return <span className="font-semibold text-[var(--accent-text)]">{line}</span>;
    }
    if (line.startsWith('```')) {
      return <span className="text-[var(--warn)]">{line}</span>;
    }
  }

  if (format === 'txt') {
    if (line.startsWith('===== ') || line.startsWith('CHUNK ') || line.startsWith('END_CHUNK ')) {
      return <span className="font-semibold text-[var(--accent-text)]">{line}</span>;
    }
    if (line.startsWith('HEADER:') || line.startsWith('LAYER_B:') || line.startsWith('LAYER_A_ENCRYPTED:')) {
      const idx = line.indexOf(':');
      return (
        <>
          <span className="font-semibold text-[var(--success)]">{line.slice(0, idx + 1)}</span>
          <span>{line.slice(idx + 1, idx + 240)}{line.length > idx + 240 ? '…' : ''}</span>
        </>
      );
    }
  }

  return <span>{line.length > 260 ? `${line.slice(0, 260)}…` : line}</span>;
}

const MAX_VIEWER_CHARS = 1_500_000;
const EXCERPT_HEAD_CHARS = 100_000;
const EXCERPT_TAIL_CHARS = 20_000;

export function VirtualizedTextViewer({ text, format, height = 420 }: VirtualizedTextViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [query, setQuery] = useState('');
  const [wrap, setWrap] = useState(false);

  const isTruncatedView = text.length > MAX_VIEWER_CHARS;
  const viewText = useMemo(() => {
    if (!isTruncatedView) return text;
    const omitted = text.length - EXCERPT_HEAD_CHARS - EXCERPT_TAIL_CHARS;
    return `${text.slice(0, EXCERPT_HEAD_CHARS)}\n\n… [${omitted.toLocaleString()} characters hidden from inline preview to keep your browser responsive — full output is preserved for Download & Verify] …\n\n${text.slice(-EXCERPT_TAIL_CHARS)}`;
  }, [text, isTruncatedView]);

  const lines = useMemo(() => viewText.split('\n'), [viewText]);
  const totalMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const found: number[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].toLowerCase().includes(q)) {
        found.push(i);
        if (found.length >= 200) break;
      }
    }
    return found;
  }, [lines, query]);

  const startIndex = Math.max(0, Math.floor(scrollTop / LINE_HEIGHT) - OVERSCAN);
  const visibleCount = Math.ceil(height / LINE_HEIGHT) + OVERSCAN * 2;
  const endIndex = Math.min(lines.length, startIndex + visibleCount);
  const visibleLines = lines.slice(startIndex, endIndex);
  const totalHeight = lines.length * LINE_HEIGHT;
  const offsetY = startIndex * LINE_HEIGHT;

  const jumpToFirstMatch = () => {
    if (totalMatches.length === 0 || !containerRef.current) return;
    containerRef.current.scrollTop = Math.max(0, totalMatches[0] * LINE_HEIGHT - height / 3);
  };

  return (
    <div className="border border-[var(--border)] rounded-[6px] overflow-hidden bg-[var(--surface-2)]">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[var(--border)] bg-[var(--surface)]">
        <div className="flex items-center gap-2 text-xs text-[var(--text-subtle)] font-mono-data">
          <span>{format.toUpperCase()}</span>
          <span aria-hidden="true">·</span>
          <span>{isTruncatedView ? 'Preview excerpt' : `${lines.length.toLocaleString()} lines`}</span>
          <span aria-hidden="true">·</span>
          <span>{text.length.toLocaleString()} chars</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 text-[var(--text-subtle)] absolute left-2.5 pointer-events-none" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && jumpToFirstMatch()}
              placeholder="Find in text…"
              aria-label="Find in serialized output"
              className="pl-8 pr-2.5 py-1 text-xs rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)] w-40 focus:w-52 transition-[width] outline-none"
            />
          </div>
          {query.trim() && (
            <button
              type="button"
              onClick={jumpToFirstMatch}
              className="text-xs text-[var(--accent-text)] hover:underline whitespace-nowrap shrink-0 font-mono-data"
            >
              {totalMatches.length} hit{totalMatches.length === 1 ? '' : 's'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setWrap((w) => !w)}
            aria-label={wrap ? 'Disable line wrap' : 'Enable line wrap'}
            aria-pressed={wrap}
            className={`p-1.5 rounded-[6px] border text-xs transition-colors ${
              wrap
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                : 'border-[var(--border)] text-[var(--text-subtle)] hover:text-[var(--text)]'
            }`}
          >
            <WrapText className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        style={{ height }}
        className="overflow-auto vault-scroll relative font-mono-data text-xs leading-[21px]"
        role="region"
        aria-label="Virtualized text package viewer"
        tabIndex={0}
      >
        <div style={{ height: wrap ? 'auto' : totalHeight, position: 'relative' }}>
          <div style={wrap ? undefined : { transform: `translateY(${offsetY}px)` }}>
            {visibleLines.map((line, idx) => {
              const lineNum = startIndex + idx;
              const isMatch = query.trim().length > 0 && line.toLowerCase().includes(query.trim().toLowerCase());
              return (
                <div
                  key={lineNum}
                  className={`flex px-3 ${
                    isMatch ? 'bg-[var(--warn-bg)]' : 'hover:bg-[var(--surface-3)]/50'
                  }`}
                >
                  <span className="select-none w-12 pr-3 text-right text-[var(--text-subtle)] shrink-0">
                    {lineNum + 1}
                  </span>
                  <span className={`text-[var(--text)] ${wrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'}`}>
                    {highlightLine(line, format)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
