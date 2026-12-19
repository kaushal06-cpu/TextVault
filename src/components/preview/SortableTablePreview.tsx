import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { toArrayBuffer } from '../../core/bytes';

interface SheetData {
  sheetName: string;
  headers: string[];
  rows: string[][];
  totalRows: number;
}

export function SortableTablePreview({ bytes }: { bytes: Uint8Array }) {
  const [data, setData] = useState<SheetData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sortCol, setSortCol] = useState<number | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  useEffect(() => {
    let cancelled = false;
    import('xlsx')
      .then((XLSX) => {
        if (cancelled) return;
        const wb = XLSX.read(toArrayBuffer(bytes), { type: 'array' });
        const first = wb.SheetNames[0];
        if (!first) {
          setError('No sheets found inside this file.');
          return;
        }
        const matrix = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[first], { header: 1, defval: '' });
        if (matrix.length === 0) {
          setError('This sheet is empty.');
          return;
        }
        setData({
          sheetName: first,
          headers: (matrix[0] || []).map((v) => String(v ?? '')),
          rows: matrix.slice(1, 201).map((r) => (r || []).map((v) => String(v ?? ''))),
          totalRows: Math.max(0, matrix.length - 1),
        });
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to parse spreadsheet.');
      });
    return () => {
      cancelled = true;
    };
  }, [bytes]);

  const sortedRows = useMemo(() => {
    if (!data || sortCol === null) return data?.rows || [];
    const copy = [...data.rows];
    copy.sort((a, b) => {
      const av = a[sortCol] || '';
      const bv = b[sortCol] || '';
      const an = Number(av);
      const bn = Number(bv);
      const cmp = !Number.isNaN(an) && !Number.isNaN(bn) && av !== '' && bv !== ''
        ? an - bn
        : av.localeCompare(bv);
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return copy;
  }, [data, sortCol, sortDir]);

  if (error) {
    return (
      <div className="p-3 rounded-[6px] border border-[var(--border)] bg-[var(--warning-soft)] text-xs text-[var(--warning)]">
        Table preview failed: {error}
      </div>
    );
  }
  if (!data) {
    return (
      <div className="p-4 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] text-xs text-[var(--text-muted)]">
        Loading spreadsheet parser…
      </div>
    );
  }

  return (
    <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
      <div className="px-3 py-1.5 border-b border-[var(--border)] bg-[var(--surface-2)] text-[11px] text-[var(--text-muted)] flex items-center justify-between">
        <span className="font-medium text-[var(--text)]">{data.sheetName}</span>
        <span className="tabular-nums">
          {data.rows.length < data.totalRows
            ? `Showing ${data.rows.length} of ${data.totalRows} rows`
            : `${data.totalRows} rows`}
        </span>
      </div>
      <div className="max-h-[420px] overflow-auto vault-scroll">
        <table className="w-full text-xs text-left border-collapse">
          <thead className="sticky top-0 bg-[var(--surface-2)] border-b border-[var(--border)]">
            <tr>
              {data.headers.map((h, i) => (
                <th key={i} className="px-3 py-2 font-semibold text-[var(--text)] whitespace-nowrap border-r last:border-r-0 border-[var(--border)]">
                  <button
                    type="button"
                    onClick={() => {
                      if (sortCol === i) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                      else {
                        setSortCol(i);
                        setSortDir('asc');
                      }
                    }}
                    className="inline-flex items-center gap-1 hover:text-[var(--accent-text)]"
                  >
                    {h || `Col ${i + 1}`}
                    {sortCol === i && (sortDir === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {sortedRows.map((row, ri) => (
              <tr key={ri} className="hover:bg-[var(--surface-2)]">
                {row.map((cell, ci) => (
                  <td key={ci} className="px-3 py-1.5 font-mono-data text-[var(--text-muted)] whitespace-nowrap border-r last:border-r-0 border-[var(--border)]">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
