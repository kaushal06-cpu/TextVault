import { useState } from 'react';
import { copyText, downloadFile } from '../core/browser';
import { bytesToBase64 } from '../core/bytes';

const MAX_READ = 120 * 1024 * 1024;
const MAX_CODE = 10 * 1024 * 1024;

interface Src { name: string; mime: string; b64: string; bytes: Uint8Array }
type Make = (s: Src) => string;

const q = JSON.stringify;
const url = (s: Src) => `data:${s.mime};base64,${s.b64}`;
const hex = (b: Uint8Array, prefix: string, sep: string) =>
  Array.from(b, (x) => prefix + x.toString(16).padStart(2, '0')).join(sep);

function tag(s: Src): string {
  if (s.mime.startsWith('image/')) return `<img src="${url(s)}" alt="${s.name}" style="max-width:100%">`;
  if (s.mime.startsWith('video/')) return `<video controls playsinline src="${url(s)}" style="max-width:100%"></video>`;
  if (s.mime.startsWith('audio/')) return `<audio controls src="${url(s)}"></audio>`;
  return `<a href="${url(s)}" download="${s.name}">Download ${s.name}</a>`;
}

const FORMATS: Record<string, [string, Make]> = {
  'HTML page': ['html', (s) => `<!doctype html>\n<meta charset="utf-8">\n<title>${s.name}</title>\n${tag(s)}\n`],
  'Data URL': ['txt', url],
  Base64: ['b64', (s) => s.b64],
  Hex: ['hex', (s) => hex(s.bytes, '', '')],
  CSS: ['css', (s) => `.asset {\n  background: url("${url(s)}") center / contain no-repeat;\n}\n`],
  Markdown: ['md', (s) => `${s.mime.startsWith('image/') ? '!' : ''}[${s.name}](${url(s)})\n`],
  JavaScript: ['js', (s) => `export const fileName = ${q(s.name)};\nexport const bytes = Uint8Array.from(atob("${s.b64}"), (c) => c.charCodeAt(0));\n`],
  TypeScript: ['ts', (s) => `export const fileName: string = ${q(s.name)};\nexport const bytes: Uint8Array = Uint8Array.from(atob("${s.b64}"), (c) => c.charCodeAt(0));\n`],
  React: ['jsx', (s) => `const src = "${url(s)}";\n\nexport default function Asset() {\n  return ${s.mime.startsWith('image/') ? `<img src={src} alt=${q(s.name)} />` : s.mime.startsWith('video/') ? '<video controls src={src} />' : s.mime.startsWith('audio/') ? '<audio controls src={src} />' : `<a href={src} download=${q(s.name)}>Download</a>`};\n}\n`],
  Python: ['py', (s) => `import base64\n\nwith open(${q(s.name)}, "wb") as f:\n    f.write(base64.b64decode("${s.b64}"))\n`],
  PHP: ['php', (s) => `<?php\nfile_put_contents('${s.name}', base64_decode('${s.b64}'));\n`],
  Go: ['go', (s) => `package main\n\nimport (\n\t"encoding/base64"\n\t"os"\n)\n\nfunc main() {\n\tb, err := base64.StdEncoding.DecodeString("${s.b64}")\n\tif err != nil {\n\t\tpanic(err)\n\t}\n\tif err := os.WriteFile(${q(s.name)}, b, 0644); err != nil {\n\t\tpanic(err)\n\t}\n}\n`],
  Dart: ['dart', (s) => `import 'dart:convert';\nimport 'dart:io';\n\nvoid main() {\n  File('${s.name}').writeAsBytesSync(base64Decode('${s.b64}'));\n}\n`],
  'C header': ['h', (s) => `const unsigned char file_data[] = {${hex(s.bytes, '0x', ',')}};\nconst unsigned long file_size = ${s.bytes.length};\n`],
  Bash: ['sh', (s) => `#!/bin/sh\nbase64 -d > '${s.name}' <<'EOF'\n${s.b64.replace(/.{76}/g, '$&\n')}\nEOF\n`],
  PowerShell: ['ps1', (s) => `[IO.File]::WriteAllBytes("$PWD\\${s.name}", [Convert]::FromBase64String("${s.b64}"))\n`],
  JSON: ['json', (s) => q({ name: s.name, type: s.mime, size: s.bytes.length, data: s.b64 }, null, 2)],
  XML: ['xml', (s) => `<?xml version="1.0" encoding="UTF-8"?>\n<file name="${s.name}" type="${s.mime}" encoding="base64">${s.b64}</file>\n`],
  YAML: ['yaml', (s) => `name: ${q(s.name)}\ntype: ${q(s.mime)}\nencoding: base64\ndata: ${s.b64}\n`],
  SQL: ['sql', (s) => `CREATE TABLE files (name TEXT, data BLOB);\nINSERT INTO files VALUES ('${s.name}', X'${hex(s.bytes, '', '')}');\n`],
};

/** An MP4/MOV without a top-level "moov" box has no playback index and cannot play anywhere. */
function missingIndex(name: string, b: Uint8Array): boolean {
  if (!/\.(mp4|mov|m4v|m4a)$/i.test(name) || b.length < 12) return false;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 0;
  while (o + 8 <= b.length) {
    if (String.fromCharCode(...b.subarray(o + 4, o + 8)) === 'moov') return false;
    let size = view.getUint32(o);
    if (size === 1 && o + 16 <= b.length) size = Number(view.getBigUint64(o + 8));
    if (size < 8) break;
    o += size;
  }
  return true;
}

export function CodeExport() {
  const [open, setOpen] = useState(false);
  const [src, setSrc] = useState<Src | null>(null);
  const [format, setFormat] = useState('HTML page');
  const [note, setNote] = useState('');

  const load = async (file: File) => {
    setSrc(null);
    if (file.size > MAX_READ) return setNote('This file is over 120 MB.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const warning = missingIndex(file.name, bytes)
      ? 'Warning: this video has no playback index (moov), so it will not play. Use the original recording. '
      : '';
    if (bytes.length > MAX_CODE) return setNote(`${warning}Code export is limited to 10 MB files.`);
    setNote(warning);
    setSrc({
      name: file.name.replace(/[^\w.\- ]/g, '_'),
      mime: file.type || 'application/octet-stream',
      b64: bytesToBase64(bytes),
      bytes,
    });
  };

  const build = () => FORMATS[format][1](src!);

  return (
    <div className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-2">
      {open && (
        <div className="tv-surface p-3 space-y-2 w-[min(92vw,360px)] text-xs shadow-xl">
          <input type="file" className="tv-input" aria-label="File to turn into code" onChange={(e) => e.target.files?.[0] && void load(e.target.files[0])} />
          <select className="tv-input" aria-label="Code format" value={format} onChange={(e) => setFormat(e.target.value)}>
            {Object.entries(FORMATS).map(([label, [ext]]) => (
              <option key={label} value={label}>{label} (.{ext})</option>
            ))}
          </select>
          {note && <p role="status" className="text-[var(--warn)]">{note}</p>}
          <div className="flex gap-2">
            <button type="button" disabled={!src} className="tv-btn-primary disabled:opacity-40" onClick={async () => setNote((await copyText(build())) ? 'Copied.' : 'Copy failed. Use Download.')}>
              Copy code
            </button>
            <button type="button" disabled={!src} className="tv-btn-secondary disabled:opacity-40" onClick={() => downloadFile(new TextEncoder().encode(build()), `${src!.name}.${FORMATS[format][0]}`, 'text/plain')}>
              Download
            </button>
          </div>
        </div>
      )}
      <button type="button" className="tv-btn-primary text-xs shadow-lg" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? 'Close' : 'Code export'}
      </button>
    </div>
  );
}
