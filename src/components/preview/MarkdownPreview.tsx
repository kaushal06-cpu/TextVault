import { useEffect, useState } from 'react';
import DOMPurify from 'dompurify';

export function MarkdownPreview({ text }: { text: string }) {
  const [html, setHtml] = useState('');

  useEffect(() => {
    let cancelled = false;
    import('marked')
      .then(async ({ marked }) => {
        const raw = await marked.parse(text);
        if (!cancelled) {
          setHtml(DOMPurify.sanitize(String(raw)));
        }
      })
      .catch(() => {
        if (!cancelled) setHtml('');
      });
    return () => {
      cancelled = true;
    };
  }, [text]);

  if (!html) {
    return (
      <div className="p-4 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] text-xs text-[var(--text-muted)]">
        Rendering Markdown…
      </div>
    );
  }

  return (
    <div
      className="p-4 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] tv-prose max-h-[420px] overflow-auto vault-scroll"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
