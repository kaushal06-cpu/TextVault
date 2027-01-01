import { useState } from 'react';
import { type Chat, parseChatUrl, CHAT_HOSTS, toText, toMarkdown, toPrintHtml } from '../core/chatLink';
import { copyText, downloadFile } from '../core/browser';

export function ChatLinkTab() {
  const [link, setLink] = useState('');
  const [pasted, setPasted] = useState('');
  const [chat, setChat] = useState<Chat | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  async function extract() {
    setBusy(true); setChat(null); setStatus('Opening the chat. This can take up to a minute.');
    try {
      const res = await fetch('/api/chat/fetch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: link }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setChat(data); setStatus(data.messages[0].role === 'page' ? 'Got the page text, without separate speakers.' : `Got ${data.messages.length} messages.`);
    } catch (e) {
      setStatus(`${(e as Error).message} You can copy the whole chat page and paste it below instead.`);
    } finally { setBusy(false); }
  }

  function usePasted() {
    const url = parseChatUrl(link);
    setChat({ title: 'AI chat', source: url ? CHAT_HOSTS[url.hostname] : 'AI', url: url?.href ?? '', messages: [{ role: 'page', text: pasted.trim() }] });
    setStatus('Ready to export.');
  }

  function printPdf() {
    const w = window.open('', '_blank');
    if (!w) { setStatus('Allow pop-ups to save as PDF.'); return; }
    w.document.write(toPrintHtml(chat!)); w.document.close(); w.print();
  }

  const save = (body: string, ext: string, mime: string) => downloadFile(body, `chat.${ext}`, mime);
  const btn = 'tv-surface px-3 py-2 text-xs font-medium text-[var(--text)] disabled:opacity-50';

  return (
    <div className="max-w-3xl space-y-4">
      <div>
        <h2 className="font-display text-2xl font-semibold tracking-tight text-[var(--text)]">Chat link</h2>
        <p className="text-sm text-[var(--text-muted)] mt-1">Paste a public share link from ChatGPT, Claude, Gemini, DeepSeek, Grok, Meta AI and others.</p>
      </div>
      <div className="flex gap-2">
        <input className="tv-input w-full px-2.5 py-2 text-xs" aria-label="Share link" placeholder="https://chatgpt.com/share/…" value={link} onChange={(e) => setLink(e.target.value)} />
        <button className={btn} disabled={busy || !link.trim()} onClick={extract}>{busy ? 'Extracting…' : 'Extract chat'}</button>
      </div>
      <textarea className="tv-input w-full px-2.5 py-2 text-xs h-24" aria-label="Copied chat text" placeholder="Link blocked? Paste the copied chat here." value={pasted} onChange={(e) => setPasted(e.target.value)} />
      {pasted.trim() && <button className={btn} onClick={usePasted}>Use pasted text</button>}
      <p role="status" className="text-xs text-[var(--text-muted)]">{status}</p>
      {chat && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <button className={btn} onClick={() => copyText(toText(chat))}>Copy text</button>
            <button className={btn} onClick={() => save(toText(chat), 'txt', 'text/plain')}>Download TXT</button>
            <button className={btn} onClick={() => save(toMarkdown(chat), 'md', 'text/markdown')}>Download Markdown</button>
            <button className={btn} onClick={() => save(JSON.stringify(chat, null, 2), 'json', 'application/json')}>Download JSON</button>
            <button className={btn} onClick={printPdf}>Save as PDF</button>
          </div>
          <pre className="tv-surface p-4 text-xs text-[var(--text)] whitespace-pre-wrap max-h-96 overflow-auto">{toText(chat)}</pre>
        </div>
      )}
    </div>
  );
}
