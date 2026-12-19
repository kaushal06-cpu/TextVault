import { useMemo, useState } from 'react';
import { CopyButton } from '../CopyButton';

interface CodePreviewProps {
  code: string;
  maxLines?: number;
  onNotify?: (msg: string) => void;
}

export function CodePreview({ code, maxLines = 400, onNotify }: CodePreviewProps) {
  const [selectionText, setSelectionText] = useState('');

  const { lines, truncated } = useMemo(() => {
    const all = code.split(/\r?\n/);
    return {
      lines: all.slice(0, maxLines),
      truncated: all.length > maxLines ? all.length - maxLines : 0,
    };
  }, [code, maxLines]);

  const handleMouseUp = () => {
    const sel = window.getSelection()?.toString() || '';
    setSelectionText(sel);
  };

  return (
    <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--border)] bg-[var(--surface-2)] text-[11px] text-[var(--text-muted)]">
        <span className="tabular-nums">{lines.length + truncated} lines</span>
        <div className="flex items-center gap-1.5">
          {selectionText && (
            <CopyButton
              value={selectionText}
              label="Copy selection"
              onCopied={onNotify}
            />
          )}
          <CopyButton value={code} label="Copy code" onCopied={onNotify} />
        </div>
      </div>

      <div className="max-h-[420px] overflow-auto vault-scroll" onMouseUp={handleMouseUp}>
        <table className="w-full border-collapse font-mono-data text-xs leading-5">
          <tbody>
            {lines.map((line, i) => (
              <tr key={i} className="hover:bg-[var(--surface-2)]">
                <td className="select-none w-11 px-2.5 text-right text-[var(--text-subtle)] border-r border-[var(--border)] align-top">
                  {i + 1}
                </td>
                <td className="px-3 whitespace-pre text-[var(--text)]">{line || ' '}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {truncated > 0 && (
          <div className="px-3 py-2 text-[11px] text-[var(--text-muted)] border-t border-[var(--border)] bg-[var(--surface-2)]">
            {truncated.toLocaleString()} more lines hidden in preview — full file is preserved in Download and Copy code.
          </div>
        )}
      </div>
    </div>
  );
}
