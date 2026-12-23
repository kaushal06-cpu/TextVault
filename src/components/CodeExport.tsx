import { useState } from 'react';
import { copyText, downloadFile } from '../core/browser';
import {
  CODE_GENERATORS,
  CODE_GROUP_LABELS,
  runCodeGenerator,
  type CodeFormatGroup,
} from '../core/codeGenerators';
import { inspectMediaBytes } from '../core/mediaForensics';

const MAX_READ = 120 * 1024 * 1024;
const MAX_CODE = 10 * 1024 * 1024;

interface LoadedSrc {
  name: string;
  mime: string;
  bytes: Uint8Array;
}

const GROUPS = Object.keys(CODE_GROUP_LABELS) as CodeFormatGroup[];

export function CodeExport() {
  const [open, setOpen] = useState(false);
  const [src, setSrc] = useState<LoadedSrc | null>(null);
  const [formatId, setFormatId] = useState('html-page');
  const [note, setNote] = useState('');

  const load = async (file: File) => {
    setSrc(null);
    if (file.size > MAX_READ) {
      setNote('This file is over 120 MB.');
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mime = file.type || 'application/octet-stream';
    const isVideo = /\.(mp4|mov|m4v|m4a)$/i.test(file.name) || mime.startsWith('video/');
    let warning = '';
    if (isVideo) {
      const forensics = inspectMediaBytes(bytes, mime);
      if (forensics.container === 'mp4' && !forensics.hasMoov) {
        warning = 'Warning: this video has no playback index (moov), so it will not play. Use the original recording. ';
      } else if (forensics.truncated) {
        warning = 'Warning: this video appears truncated. ';
      }
    }
    if (bytes.length > MAX_CODE) {
      setNote(`${warning}Code export is limited to 10 MB files.`);
      return;
    }
    setNote(warning);
    setSrc({
      name: file.name.replace(/[^\w.\- ]/g, '_'),
      mime,
      bytes,
    });
  };

  const generateCurrent = () => {
    if (!src) return { code: '', ext: 'txt', error: 'Select a file first.' };
    const res = runCodeGenerator(formatId, src);
    return { code: res.code, ext: res.spec.ext, error: res.error };
  };

  return (
    <div className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-2">
      {open && (
        <div className="tv-surface p-3.5 space-y-2.5 w-[min(92vw,370px)] text-xs shadow-xl">
          <div className="font-semibold text-[var(--text)]">Quick Code Export ({CODE_GENERATORS.length} formats)</div>
          <input
            type="file"
            className="tv-input"
            aria-label="File to turn into code"
            onChange={(e) => e.target.files?.[0] && void load(e.target.files[0])}
          />
          <select
            className="tv-input"
            aria-label="Code format"
            value={formatId}
            onChange={(e) => setFormatId(e.target.value)}
          >
            {GROUPS.map((group) => (
              <optgroup key={group} label={CODE_GROUP_LABELS[group]}>
                {CODE_GENERATORS.filter((g) => g.group === group).map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label} (.{g.ext})
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          {note && (
            <p role="status" className="text-[var(--warn)] leading-snug">
              {note}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={!src}
              className="tv-btn-primary disabled:opacity-40"
              onClick={async () => {
                const res = generateCurrent();
                if (res.error) {
                  setNote(res.error);
                  return;
                }
                setNote((await copyText(res.code)) ? 'Copied.' : 'Copy failed. Use Download.');
              }}
            >
              Copy code
            </button>
            <button
              type="button"
              disabled={!src}
              className="tv-btn-secondary disabled:opacity-40"
              onClick={() => {
                const res = generateCurrent();
                if (res.error) {
                  setNote(res.error);
                  return;
                }
                downloadFile(new TextEncoder().encode(res.code), `${src!.name}.${res.ext}`, 'text/plain');
              }}
            >
              Download
            </button>
          </div>
        </div>
      )}
      <button
        type="button"
        className="tv-btn-primary text-xs shadow-lg"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {open ? 'Close' : 'Code export'}
      </button>
    </div>
  );
}
