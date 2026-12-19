import { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { createBytesObjectUrl, toArrayBuffer } from '../core/bytes';
import { formatBytes } from '../core/codec';
import type { FileCategory } from '../types/vault';
import { ErrorBoundary } from './ErrorBoundary';

interface FilePreviewProps {
  bytes: Uint8Array;
  filename: string;
  mimeType: string;
  category: FileCategory;
  compareOriginalBytes?: Uint8Array;
}

function PreviewContent({
  bytes,
  filename,
  mimeType,
  category,
  compareOriginalBytes,
}: FilePreviewProps) {
  const [objectUrl, setObjectUrl] = useState('');
  const [origUrl, setOrigUrl] = useState('');

  useEffect(() => {
    const url = createBytesObjectUrl(bytes, mimeType);
    setObjectUrl(url);
    return () => {
      window.setTimeout(() => URL.revokeObjectURL(url), 500);
    };
  }, [bytes, mimeType]);

  useEffect(() => {
    if (!compareOriginalBytes) {
      setOrigUrl('');
      return;
    }
    const url = createBytesObjectUrl(compareOriginalBytes, mimeType);
    setOrigUrl(url);
    return () => {
      window.setTimeout(() => URL.revokeObjectURL(url), 500);
    };
  }, [compareOriginalBytes, mimeType]);

  const textSnippet = useMemo(() => {
    if (
      category === 'text' ||
      mimeType.startsWith('text/') ||
      mimeType === 'image/svg+xml' ||
      mimeType === 'application/json' ||
      mimeType === 'application/xml'
    ) {
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, Math.min(bytes.length, 6000)));
    }
    return '';
  }, [bytes, category, mimeType]);

  const sheetTable = useMemo(() => {
    const lower = filename.toLowerCase();
    if (category !== 'xlsx' && !lower.endsWith('.csv') && !lower.endsWith('.tsv')) return null;
    try {
      const wb = XLSX.read(toArrayBuffer(bytes), { type: 'array' });
      const first = wb.SheetNames[0];
      if (!first) return null;
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[first], { header: 1, defval: '' });
      if (matrix.length === 0) return null;
      return {
        sheetName: first,
        headers: (matrix[0] || []).map((v) => String(v ?? '')),
        rows: matrix.slice(1, 26).map((r) => (r || []).map((v) => String(v ?? ''))),
      };
    } catch {
      return null;
    }
  }, [bytes, filename, category]);

  if ((category === 'image' || mimeType.startsWith('image/')) && objectUrl) {
    return (
      <div className="space-y-4">
        <div className={`grid gap-4 ${origUrl ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}>
          {origUrl && (
            <figure className="space-y-1.5">
              <figcaption className="text-xs text-slate-500 dark:text-slate-400">Original Source</figcaption>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 p-3 flex items-center justify-center min-h-[180px]">
                <img src={origUrl} alt="Original source preview" className="max-h-72 object-contain rounded-lg" />
              </div>
            </figure>
          )}
          <figure className="space-y-1.5">
            {origUrl && (
              <figcaption className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                Restored Output (100% Identical)
              </figcaption>
            )}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#334155_1px,transparent_1px)] [background-size:14px_14px] p-3 flex items-center justify-center min-h-[180px]">
              {/* Safe rendering of SVG & raster images via blob URL inside <img> (never innerHTML) */}
              <img src={objectUrl} alt={`Preview of ${filename}`} className="max-h-72 object-contain rounded-lg" />
            </div>
          </figure>
        </div>
        {mimeType === 'image/svg+xml' && textSnippet && (
          <pre className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono-data text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap max-h-56 overflow-auto vault-scroll">
            {textSnippet}
          </pre>
        )}
      </div>
    );
  }

  if ((category === 'audio' || mimeType.startsWith('audio/')) && objectUrl) {
    return <audio controls src={objectUrl} className="w-full" />;
  }

  if ((category === 'video' || mimeType.startsWith('video/')) && objectUrl) {
    return <video controls src={objectUrl} className="w-full max-h-96 rounded-xl bg-black" />;
  }

  if ((category === 'pdf' || mimeType === 'application/pdf') && objectUrl) {
    return (
      <iframe
        title={`PDF preview of ${filename}`}
        src={objectUrl}
        className="w-full h-96 rounded-xl border border-slate-200 dark:border-slate-800 bg-white"
      />
    );
  }

  if (sheetTable) {
    return (
      <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
        <div className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800">
          {sheetTable.sheetName} (showing up to 25 rows)
        </div>
        <table className="w-full text-xs text-left">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              {sheetTable.headers.map((h, i) => (
                <th key={i} className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                  {h || `Col ${i + 1}`}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheetTable.rows.map((row, ri) => (
              <tr key={ri} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800/70">
                {row.map((cell, ci) => (
                  <td key={ci} className="px-3 py-1.5 font-mono-data text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (textSnippet) {
    return (
      <pre className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono-data text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap max-h-80 overflow-auto vault-scroll">
        {textSnippet}
        {bytes.length > 6000 ? '\n…[preview truncated — full file included in download]' : ''}
      </pre>
    );
  }

  return (
    <p className="text-xs text-slate-600 dark:text-slate-400">
      Ready to download <span className="font-mono-data text-slate-900 dark:text-slate-100">{filename}</span> ({formatBytes(bytes.length)}).
    </p>
  );
}

export function FilePreview(props: FilePreviewProps) {
  return (
    <ErrorBoundary>
      <PreviewContent {...props} />
    </ErrorBoundary>
  );
}
