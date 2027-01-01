import { useState } from 'react';
import { downloadFile } from '../core/browser';

interface Msg {
  role: string;
  text: string;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const toTxt = (m: Msg[]) => m.map((x) => `${x.role.toUpperCase()}:\n${x.text}`).join('\n\n');
const toMd = (m: Msg[]) => m.map((x) => `## ${x.role}\n\n${x.text}`).join('\n\n');
const toHtml = (m: Msg[]) =>
  `<!doctype html><meta charset="utf-8"><title>Chat export</title><style>body{font:14px/1.5 system-ui,sans-serif;max-width:720px;margin:24px auto;padding:0 16px}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}</style>${m
    .map((x) => `<h3>${esc(x.role)}</h3><pre>${esc(x.text)}</pre>`)
    .join('')}`;

// The browser's print dialog saves as PDF and handles every language and emoji.
function printPdf(html: string) {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0';
  frame.onload = () => {
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 60000);
  };
  frame.srcdoc = html;
  document.body.appendChild(frame);
}

export function ChatImport() {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [pasted, setPasted] = useState('');
  const [chat, setChat] = useState<Msg[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const extract = async () => {
    setBusy(true);
    setChat([]);
    setNote('Reading the chat…');
    try {
      const r = await fetch('/api/chat-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error);
      setChat(data.messages);
      setNote(`Extracted ${data.messages.length} block(s). Check the preview is complete before saving.`);
    } catch (e) {
      setNote(e instanceof Error ? e.message : 'Extraction failed.');
    } finally {
      setBusy(false);
    }
  };

  const remove = () => {
    setUrl('');
    setPasted('');
    setChat([]);
    setNote('');
  };

  const save = (content: string, ext: string, mime: string) =>
    downloadFile(new TextEncoder().encode(content), `chat.${ext}`, mime);

  return (
    <div className="fixed bottom-4 left-4 z-40 flex flex-col items-start gap-2">
      {open && (
        <div className="tv-surface p-3.5 space-y-2.5 w-[min(92vw,370px)] max-h-[75vh] overflow-auto text-xs shadow-xl">
          <div className="font-semibold text-[var(--text)]">Import an AI chat</div>
          <input className="tv-input w-full" type="url" aria-label="Chat share link" placeholder="Paste a public share link" value={url} onChange={(e) => setUrl(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <button type="button" className="tv-btn-primary disabled:opacity-40" disabled={busy || !url} onClick={() => void extract()}>
              Extract chat
            </button>
            <button type="button" className="tv-btn-secondary disabled:opacity-40" disabled={busy || (!url && !pasted && !chat.length)} onClick={remove}>
              Remove
            </button>
          </div>
          <a className="block underline" href="/save-chat.html" target="_blank" rel="noreferrer">
            Link not working? Use the Save chat bookmark
          </a>
          <textarea className="tv-input w-full h-20" aria-label="Copied chat text" placeholder="Or paste the copied chat here" value={pasted} onChange={(e) => setPasted(e.target.value)} />
          <button type="button" className="tv-btn-secondary disabled:opacity-40" disabled={!pasted.trim()} onClick={() => { setChat([{ role: 'transcript', text: pasted.trim() }]); setNote('Using pasted text.'); }}>
            Use pasted text
          </button>
          {note && <p role="status" className="leading-snug">{note}</p>}
          {chat.length > 0 && (
            <>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap">{toTxt(chat)}</pre>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="tv-btn-secondary" onClick={() => save(toTxt(chat), 'txt', 'text/plain')}>TXT</button>
                <button type="button" className="tv-btn-secondary" onClick={() => save(toMd(chat), 'md', 'text/markdown')}>Markdown</button>
                <button type="button" className="tv-btn-secondary" onClick={() => save(JSON.stringify(chat, null, 2), 'json', 'application/json')}>JSON</button>
                <button type="button" className="tv-btn-secondary" onClick={() => save(toHtml(chat), 'html', 'text/html')}>HTML</button>
                <button type="button" className="tv-btn-secondary" onClick={() => printPdf(toHtml(chat))}>PDF</button>
              </div>
            </>
          )}
        </div>
      )}
      <button type="button" className="tv-btn-primary text-xs shadow-lg" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? 'Close' : 'Import chat'}
      </button>
    </div>
  );
}
