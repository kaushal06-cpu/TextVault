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
      let valClass = 'text-slate-700 dark:text-slate-300';
      if (value.startsWith('"')) valClass = 'text-teal-700 dark:text-teal-300';
      else if (/^-?\d/.test(value)) valClass = 'text-amber-700 dark:text-amber-300';
      else if (/^(true|false|null)/.test(value)) valClass = 'text-rose-700 dark:text-rose-300';
      return (
        <>
          {indent}
          <span className="text-indigo-700 dark:text-indigo-300">{key}</span>
          <span className="text-slate-400">{colon}</span>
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
          <span className="text-indigo-700 dark:text-indigo-300">{key}</span>
          <span className="text-slate-400">{colon}</span>
          <span className="text-teal-700 dark:text-teal-300">{val.length > 260 ? `${val.slice(0, 260)}…` : val}</span>
        </>
      );
    }
  }

  if (format === 'markdown') {
    if (line.startsWith('#')) {
      return <span className="font-semibold text-indigo-700 dark:text-indigo-300">{line}</span>;
    }
    if (line.startsWith('```')) {
      return <span className="text-amber-700 dark:text-amber-300">{line}</span>;
    }
  }

  if (format === 'txt') {
    if (line.startsWith('===== ') || line.startsWith('CHUNK ') || line.startsWith('END_CHUNK ')) {
      return <span className="font-semibold text-indigo-700 dark:text-indigo-300">{line}</span>;
    }
    if (line.startsWith('HEADER:') || line.startsWith('LAYER_B:') || line.startsWith('LAYER_A_ENCRYPTED:')) {
      const idx = line.indexOf(':');
      return (
        <>
          <span className="font-semibold text-teal-700 dark:text-teal-300">{line.slice(0, idx + 1)}</span>
          <span>{line.slice(idx + 1, idx + 240)}{line.length > idx + 240 ? '…' : ''}</span>
        </>
      );
    }
  }

  return <span>{line.length > 260 ? `${line.slice(0, 260)}…` : line}</span>;
}

export function VirtualizedTextViewer({ text, format, height = 420 }: VirtualizedTextViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [query, setQuery] = useState('');
  const [wrap, setWrap] = useState(false);

  const lines = useMemo(() => text.split('\n'), [text]);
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
    <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-slate-50/80 dark:bg-slate-950/70">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono-data">
          <span>{format.toUpperCase()}</span>
          <span aria-hidden="true">·</span>
          <span>{lines.length.toLocaleString()} lines</span>
          <span aria-hidden="true">·</span>
          <span>{text.length.toLocaleString()} chars</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && jumpToFirstMatch()}
              placeholder="Find in text…"
              aria-label="Find in serialized output"
              className="pl-8 pr-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100 w-40 focus:w-52 transition-[width] outline-none"
            />
          </div>
          {query.trim() && (
            <button
              type="button"
              onClick={jumpToFirstMatch}
              className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap shrink-0 font-mono-data"
            >
              {totalMatches.length} hit{totalMatches.length === 1 ? '' : 's'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setWrap((w) => !w)}
            aria-label={wrap ? 'Disable line wrap' : 'Enable line wrap'}
            aria-pressed={wrap}
            className={`p-1.5 rounded-lg border text-xs transition-colors ${
              wrap
                ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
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
                    isMatch ? 'bg-amber-100/70 dark:bg-amber-900/30' : 'hover:bg-slate-200/40 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <span className="select-none w-12 pr-3 text-right text-slate-400 dark:text-slate-600 shrink-0">
                    {lineNum + 1}
                  </span>
                  <span className={`text-slate-800 dark:text-slate-200 ${wrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'}`}>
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
