import { useEffect, useMemo, useRef, useState } from 'react';
import { copyText, downloadFile } from '../core/browser';
import {
  buildSaveChatGuideHtml,
  getSaveChatBookmarkletCode,
  getSaveChatConsoleScript,
} from '../core/saveChatBookmark';

interface SaveChatBookmarkModalProps {
  open: boolean;
  onClose: () => void;
  onPasteFromClipboard?: () => void;
  onPickLocalFiles?: () => void;
  onPickSavedFile?: () => void;
}

export function SaveChatBookmarkModal({
  open,
  onClose,
  onPasteFromClipboard,
  onPickLocalFiles,
  onPickSavedFile,
}: SaveChatBookmarkModalProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [advancedTab, setAdvancedTab] = useState<'computer' | 'bookmark'>('computer');
  const [copiedKey, setCopiedKey] = useState<'console' | 'bookmark' | null>(null);
  const dragLinkRef = useRef<HTMLAnchorElement>(null);

  const consoleScript = useMemo(() => getSaveChatConsoleScript(), []);
  const bookmarkCode = useMemo(() => getSaveChatBookmarkletCode(), []);

  useEffect(() => {
    if (!open || !showAdvanced || advancedTab !== 'bookmark') return;
    if (dragLinkRef.current) {
      dragLinkRef.current.setAttribute('href', bookmarkCode);
    }
  }, [open, showAdvanced, advancedTab, bookmarkCode]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleCopy = async (text: string, key: 'console' | 'bookmark') => {
    const ok = await copyText(text);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    }
  };

  const handleDownloadGuide = () => {
    downloadFile(
      new TextEncoder().encode(buildSaveChatGuideHtml()),
      'save-chat-helper.html',
      'text/html;charset=utf-8',
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="save-chat-helper-title"
      onClick={onClose}
    >
      <div
        className="tv-surface w-full max-w-md max-h-[88vh] overflow-auto p-4 space-y-3 text-xs shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="save-chat-helper-title" className="text-sm font-semibold text-[var(--text)]">
              Easy ways to bring in your chat &amp; files
            </h2>
            <p className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug">
              Pick whichever option feels simplest — no setup needed.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            className="tv-btn-secondary px-2 py-0.5 text-xs shrink-0"
            onClick={onClose}
          >
            Close
          </button>
        </div>

        {/* Option 1: Copy & Paste */}
        <div className="tv-surface-subtle p-3 space-y-2 rounded border border-[var(--border)]">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold text-[11px] shrink-0">
              1
            </span>
            <div className="font-semibold text-[var(--text)]">Copy &amp; Paste (Easiest)</div>
          </div>
          <p className="text-[11px] text-[var(--text-muted)] leading-snug">
            Open your chat in ChatGPT, Claude, Grok, or any AI app → select the conversation → copy it → tap the button below.
          </p>
          {onPasteFromClipboard && (
            <button
              type="button"
              className="tv-btn-primary"
              onClick={() => {
                onPasteFromClipboard();
                onClose();
              }}
            >
              Paste copied chat now
            </button>
          )}
        </div>

        {/* Option 2: Add original files */}
        <div className="tv-surface-subtle p-3 space-y-2 rounded border border-[var(--border)]">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold text-[11px] shrink-0">
              2
            </span>
            <div className="font-semibold text-[var(--text)]">Add missing PDFs, images, or files</div>
          </div>
          <p className="text-[11px] text-[var(--text-muted)] leading-snug">
            Grok and Claude hide private uploaded files from public share links. Save the file from your chat, then pick it here (or drag &amp; drop it onto Import chat) to bundle everything into <strong>ZIP + Files</strong>.
          </p>
          <div className="flex flex-wrap gap-2">
            {onPickLocalFiles && (
              <button
                type="button"
                className="tv-btn-secondary"
                onClick={() => {
                  onClose();
                  onPickLocalFiles();
                }}
              >
                + Pick files from device
              </button>
            )}
            {onPickSavedFile && (
              <button
                type="button"
                className="tv-btn-secondary"
                onClick={() => {
                  onClose();
                  onPickSavedFile();
                }}
              >
                Import saved chat file
              </button>
            )}
          </div>
        </div>

        {/* Option 3: Optional auto-saver for long private chats */}
        <div className="border-t border-[var(--border)] pt-2.5 space-y-2">
          <button
            type="button"
            aria-expanded={showAdvanced}
            className="w-full flex items-center justify-between text-left text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
            onClick={() => setShowAdvanced((v) => !v)}
          >
            <span>Need to auto-save a very long private chat? (Optional)</span>
            <span className="ml-2">{showAdvanced ? 'Hide' : 'Show'}</span>
          </button>

          {showAdvanced && (
            <div className="space-y-2.5 pt-1">
              <div className="flex gap-1.5" role="group" aria-label="Auto-save method">
                <button
                  type="button"
                  aria-pressed={advancedTab === 'computer'}
                  className={`px-2.5 py-1 rounded border text-[11px] font-medium cursor-pointer transition-colors ${
                    advancedTab === 'computer'
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent-text)]'
                      : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text)] hover:bg-[var(--surface-2)]'
                  }`}
                  onClick={() => setAdvancedTab('computer')}
                >
                  On Computer
                </button>
                <button
                  type="button"
                  aria-pressed={advancedTab === 'bookmark'}
                  className={`px-2.5 py-1 rounded border text-[11px] font-medium cursor-pointer transition-colors ${
                    advancedTab === 'bookmark'
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent-text)]'
                      : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text)] hover:bg-[var(--surface-2)]'
                  }`}
                  onClick={() => setAdvancedTab('bookmark')}
                >
                  Bookmark (optional)
                </button>
              </div>

              {advancedTab === 'computer' ? (
                <div className="tv-surface-subtle p-2.5 space-y-2 rounded text-[11px] leading-snug">
                  <ol className="list-decimal pl-4 space-y-1 text-[var(--text)]">
                    <li>Open your original chat tab in Chrome or Edge.</li>
                    <li>Click <strong>Copy quick command</strong> below.</li>
                    <li>
                      Press <kbd className="px-1 py-0.5 rounded bg-[var(--surface-3)] font-mono text-[10px]">F12</kbd> → click <strong>Console</strong> → paste → press <strong>Enter</strong>.
                    </li>
                    <li>It downloads your chat file and accessible attachments locally. Come back and click <strong>Import file</strong>.</li>
                  </ol>
                  <button
                    type="button"
                    className="tv-btn-primary"
                    onClick={() => void handleCopy(consoleScript, 'console')}
                  >
                    {copiedKey === 'console' ? 'Copied command!' : 'Copy quick command'}
                  </button>
                </div>
              ) : (
                <div className="tv-surface-subtle p-2.5 space-y-2 rounded text-[11px] leading-snug">
                  <p className="text-[var(--text-muted)]">
                    Drag the button to your bookmarks bar, or copy the code into a new bookmark&apos;s URL and tap it while viewing your chat.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <a
                      ref={dragLinkRef}
                      className="tv-btn-primary inline-flex items-center cursor-grab active:cursor-grabbing select-none no-underline"
                      onClick={(e) => {
                        e.preventDefault();
                        void handleCopy(bookmarkCode, 'bookmark');
                      }}
                    >
                      Save chat + files
                    </a>
                    <button
                      type="button"
                      className="tv-btn-secondary"
                      onClick={() => void handleCopy(bookmarkCode, 'bookmark')}
                    >
                      {copiedKey === 'bookmark' ? 'Copied!' : 'Copy code'}
                    </button>
                    <button
                      type="button"
                      className="tv-btn-secondary"
                      onClick={handleDownloadGuide}
                    >
                      Save offline guide
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
