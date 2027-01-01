import { useEffect, useRef, useState } from 'react';
import JSZip from 'jszip';
import { copyText, downloadFile, readClipboardText } from '../core/browser';
import { buildChatPdf, type ChatPdfAttachment } from '../core/chatPdf';
import { SaveChatBookmarkModal } from './SaveChatBookmarkModal';

type AttachmentKind =
  | 'image'
  | 'gif'
  | 'video'
  | 'audio'
  | 'pdf'
  | 'archive'
  | 'document'
  | 'file'
  | 'hidden';

const ALLOWED_KINDS = new Set<AttachmentKind>([
  'image',
  'gif',
  'video',
  'audio',
  'pdf',
  'archive',
  'document',
  'file',
  'hidden',
]);

interface ChatAttachment {
  id?: string;
  name: string;
  kind: AttachmentKind;
  mimeType?: string;
  sizeBytes?: number;
  url?: string;
  textContent?: string;
  hidden?: boolean;
  messageIndex?: number;
  sourceLabel?: string;
  local?: boolean;
  previewUrl?: string;
}

interface Msg {
  role: string;
  text: string;
  attachments?: ChatAttachment[];
}

const MAX_IMPORT_JSON_BYTES = 15 * 1024 * 1024;
const MAX_TEXT_ATTACHMENT_BYTES = 2 * 1024 * 1024;

const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const isSafeHref = (raw?: string): raw is string => {
  if (!raw) return false;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(raw)) return true;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:';
  } catch {
    return false;
  }
};

const classifyLocalFile = (name: string, mime?: string): AttachmentKind => {
  const m = (mime || '').toLowerCase();
  const s = name.toLowerCase();
  if (m === 'image/gif' || /\.gif$/i.test(s)) return 'gif';
  if (m.startsWith('image/') || /\.(png|jpe?g|webp|svg|avif|bmp|heic)$/i.test(s)) return 'image';
  if (m.startsWith('video/') || /\.(mp4|webm|mov|m4v|mkv|avi)$/i.test(s)) return 'video';
  if (m.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|flac|aac)$/i.test(s)) return 'audio';
  if (m === 'application/pdf' || /\.pdf$/i.test(s)) return 'pdf';
  if (/zip|rar|7z|tar|gzip/i.test(m) || /\.(zip|rar|7z|tar|gz)$/i.test(s)) return 'archive';
  if (
    /word|excel|powerpoint|officedocument|csv|json|markdown|text/i.test(m) ||
    /\.(docx?|xlsx?|pptx?|csv|txt|md|json|rtf|odt)$/i.test(s)
  ) {
    return 'document';
  }
  return 'file';
};

const sanitizeImportedAttachment = (raw: unknown): ChatAttachment | null => {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const rawName = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'attachment';
  const name = rawName.slice(0, 160);
  const rawKind = typeof obj.kind === 'string' ? obj.kind.toLowerCase() : '';
  const mimeType =
    typeof obj.mimeType === 'string' && obj.mimeType.trim()
      ? obj.mimeType.trim().slice(0, 100)
      : undefined;
  const kind: AttachmentKind = ALLOWED_KINDS.has(rawKind as AttachmentKind)
    ? (rawKind as AttachmentKind)
    : classifyLocalFile(name, mimeType);
  const rawUrl = typeof obj.url === 'string' ? obj.url.trim() : undefined;
  const url = isSafeHref(rawUrl) ? rawUrl : undefined;
  const textContent =
    typeof obj.textContent === 'string' &&
    obj.textContent.length > 0 &&
    obj.textContent.length <= MAX_TEXT_ATTACHMENT_BYTES
      ? obj.textContent
      : undefined;
  const sizeBytes =
    typeof obj.sizeBytes === 'number' && Number.isFinite(obj.sizeBytes) && obj.sizeBytes > 0
      ? obj.sizeBytes
      : textContent
        ? new TextEncoder().encode(textContent).byteLength
        : undefined;
  const messageIndex =
    typeof obj.messageIndex === 'number' && Number.isInteger(obj.messageIndex) && obj.messageIndex >= 0
      ? obj.messageIndex
      : undefined;
  const hidden = Boolean(obj.hidden) || kind === 'hidden';
  return {
    name,
    kind,
    mimeType,
    sizeBytes,
    url,
    textContent,
    hidden: hidden || undefined,
    messageIndex,
  };
};

const stripLocalFields = (items: ChatAttachment[]) =>
  items.map(({ local: _local, previewUrl: _previewUrl, ...rest }) => rest);

const formatSize = (bytes?: number) => {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const slugify = (raw: string) =>
  raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'chat';

const safeZipFilename = (raw: string, index: number) => {
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+/, '').slice(0, 90);
  return `${String(index + 1).padStart(2, '0')}-${cleaned || 'attachment'}`;
};

const kindBadge = (kind: AttachmentKind) => {
  switch (kind) {
    case 'image':
      return 'IMG';
    case 'gif':
      return 'GIF';
    case 'video':
      return 'VIDEO';
    case 'audio':
      return 'AUDIO';
    case 'pdf':
      return 'PDF';
    case 'archive':
      return 'ZIP';
    case 'document':
      return 'DOC';
    case 'hidden':
      return 'HIDDEN';
    default:
      return 'FILE';
  }
};

const toTxt = (m: Msg[], title?: string, platform?: string, extraAtts?: ChatAttachment[]) => {
  const header = [title, platform].filter(Boolean).join(' — ');
  const body = m
    .map((x) => {
      const attLines = (x.attachments ?? []).map((a) =>
        a.url
          ? `[${kindBadge(a.kind)}] ${a.name} (${a.url})`
          : `[${kindBadge(a.kind)}] ${a.name}`,
      );
      return `${x.role.toUpperCase()}:\n${x.text}${attLines.length ? `\n${attLines.join('\n')}` : ''}`;
    })
    .join('\n\n');
  const localLines = (extraAtts ?? [])
    .filter((a) => a.local)
    .map((a) => `[${kindBadge(a.kind)}] ${a.name}${a.sizeBytes ? ` (${formatSize(a.sizeBytes)})` : ''} — attached locally`);
  const localSection = localLines.length ? `\n\nATTACHED FILES:\n${localLines.join('\n')}` : '';
  return `${header ? `${header}\n\n` : ''}${body}${localSection}`;
};

const toMd = (m: Msg[], title?: string, platform?: string, extraAtts?: ChatAttachment[]) => {
  const heading = title ? `# ${title}${platform ? ` (${platform})` : ''}\n\n` : '';
  const body = m
    .map((x) => {
      const attLines = (x.attachments ?? []).map((a) => {
        if (a.url && (a.kind === 'image' || a.kind === 'gif')) {
          return `![${a.name}](${a.url})`;
        }
        if (a.url) {
          return `- [${kindBadge(a.kind)}: ${a.name}](${a.url})`;
        }
        return `- _${kindBadge(a.kind)}: ${a.name}_`;
      });
      return `## ${x.role}\n\n${x.text}${attLines.length ? `\n\n${attLines.join('\n')}` : ''}`;
    })
    .join('\n\n');
  const localLines = (extraAtts ?? [])
    .filter((a) => a.local)
    .map((a) => `- _${kindBadge(a.kind)}: ${a.name}${a.sizeBytes ? ` (${formatSize(a.sizeBytes)})` : ''} (attached locally)_`);
  const localSection = localLines.length ? `\n\n## Attached Files\n\n${localLines.join('\n')}` : '';
  return `${heading}${body}${localSection}`;
};

const toHtml = (m: Msg[], title?: string, platform?: string, extraAtts?: ChatAttachment[]) => {
  const docTitle = title || (platform ? `${platform} chat export` : 'Chat export');
  const renderAtt = (a: ChatAttachment) => {
    const safeUrl = isSafeHref(a.url) ? a.url : undefined;
    const sizeLabel = formatSize(a.sizeBytes);
    if (safeUrl && (a.kind === 'image' || a.kind === 'gif')) {
      return `<div class="att"><img src="${esc(safeUrl)}" alt="${esc(a.name)}" loading="lazy" /><div class="att-cap">${esc(kindBadge(a.kind))} · ${esc(a.name)}${sizeLabel ? ` (${esc(sizeLabel)})` : ''}</div></div>`;
    }
    if (safeUrl) {
      return `<div class="att-row"><span class="badge">${esc(kindBadge(a.kind))}</span> <a href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">${esc(a.name)}</a>${sizeLabel ? ` <span class="meta-inline">(${esc(sizeLabel)})</span>` : ''}</div>`;
    }
    return `<div class="att-row muted"><span class="badge">${esc(kindBadge(a.kind))}</span> ${esc(a.name)}${sizeLabel ? ` <span class="meta-inline">(${esc(sizeLabel)})</span>` : ''}${a.local ? ' <span class="meta-inline">(bundled in ZIP)</span>' : ''}</div>`;
  };
  const localAtts = (extraAtts ?? []).filter((a) => a.local);
  const localHtml = localAtts.length
    ? `<h2>Attached files</h2>${localAtts.map(renderAtt).join('')}`
    : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(docTitle)}</title><style>body{font:14px/1.55 system-ui,sans-serif;max-width:760px;margin:28px auto;padding:0 18px;color:#151618}h1{font-size:20px;margin:0 0 4px}h2{font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:#565a61;margin:18px 0 6px}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;margin:0;padding:10px 12px;border:1px solid #dfdfd9;border-radius:6px;background:#f7f7f5}.meta{font-size:12px;color:#6f747c;margin-bottom:18px}.att{margin-top:8px}.att img{max-width:100%;max-height:420px;border-radius:6px;border:1px solid #dfdfd9}.att-cap{font-size:11px;color:#565a61;margin-top:2px}.att-row{margin-top:6px;font-size:12px;padding:6px 8px;border:1px solid #dfdfd9;border-radius:6px;background:#ffffff}.att-row.muted{color:#6f747c}.badge{display:inline-block;font-size:10px;font-weight:600;padding:1px 5px;border-radius:4px;background:#efefec;color:#151618;margin-right:4px}.meta-inline{color:#6f747c}</style></head><body><h1>${esc(docTitle)}</h1>${platform ? `<div class="meta">Source: ${esc(platform)} · ${m.length} messages</div>` : ''}${m
    .map((x) => {
      const atts = (x.attachments ?? []).map(renderAtt).join('');
      return `<h2>${esc(x.role)}</h2><pre>${esc(x.text)}</pre>${atts}`;
    })
    .join('')}${localHtml}</body></html>`;
};

function parsePastedTranscript(raw: string): Msg[] {
  const text = raw.trim();
  if (!text) return [];
  const lines = text.split(/\r?\n/);
  const roleRe =
    /^(YOU|USER|HUMAN|ASSISTANT|AI|MODEL|BOT|CLAUDE|CHATGPT|GEMINI|GROK|DEEPSEEK|INDUS|PERPLEXITY|META AI|MESSAGE)\s*:\s*(.*)$/i;
  const parsed: Msg[] = [];
  let curRole: string | null = null;
  let buf: string[] = [];

  const flush = () => {
    const body = buf.join('\n').trim();
    if (curRole && body) parsed.push({ role: curRole, text: body });
    buf = [];
  };

  for (const line of lines) {
    const m = line.match(roleRe);
    if (m) {
      flush();
      const label = m[1].toLowerCase();
      curRole = ['you', 'user', 'human'].includes(label)
        ? 'user'
        : label === 'message'
          ? 'message'
          : 'assistant';
      if (m[2].trim()) buf.push(m[2]);
    } else {
      buf.push(line);
    }
  }
  flush();
  if (parsed.length >= 2) return parsed;
  return [{ role: 'transcript', text }];
}

function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; mime: string } | null {
  const m = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i);
  if (!m) return null;
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return { bytes, mime: m[1].toLowerCase() };
}

export function ChatImport() {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [pasted, setPasted] = useState('');
  const [chat, setChat] = useState<Msg[]>([]);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [hiddenNotice, setHiddenNotice] = useState(false);
  const [meta, setMeta] = useState<{ platform?: string; title?: string }>({});
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [zipBusy, setZipBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [bookmarkOpen, setBookmarkOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [copied, setCopied] = useState(false);
  const [selectedFormat, setSelectedFormat] = useState<'txt' | 'md' | 'json' | 'html' | 'pdf' | 'zip'>('txt');

  const localFilesRef = useRef<Map<string, File>>(new Map());
  const previewUrlsRef = useRef<Set<string>>(new Set());
  const importFileInputRef = useRef<HTMLInputElement>(null);
  const attachFilesInputRef = useRef<HTMLInputElement>(null);

  const revokePreviewUrl = (u?: string) => {
    if (u && previewUrlsRef.current.has(u)) {
      URL.revokeObjectURL(u);
      previewUrlsRef.current.delete(u);
    }
  };

  const clearLocalFiles = () => {
    localFilesRef.current.clear();
    previewUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    previewUrlsRef.current.clear();
  };

  useEffect(() => {
    return () => {
      previewUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      previewUrlsRef.current.clear();
      localFilesRef.current.clear();
    };
  }, []);

  const fetchAttachmentBytes = async (
    att: ChatAttachment,
  ): Promise<{ bytes: Uint8Array; mime: string } | null> => {
    if (att.local && att.id) {
      const file = localFilesRef.current.get(att.id);
      if (!file) return null;
      const buf = await file.arrayBuffer();
      return {
        bytes: new Uint8Array(buf),
        mime: file.type || att.mimeType || 'application/octet-stream',
      };
    }
    if (att.textContent) {
      return {
        bytes: new TextEncoder().encode(att.textContent),
        mime: att.mimeType || 'text/plain;charset=utf-8',
      };
    }
    if (!att.url) return null;
    if (att.url.startsWith('data:')) {
      return dataUrlToBytes(att.url);
    }
    const proxyUrl = `/api/chat-asset?url=${encodeURIComponent(att.url)}&name=${encodeURIComponent(att.name)}`;
    const res = await fetch(proxyUrl);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    const mime = res.headers.get('content-type') || att.mimeType || 'application/octet-stream';
    return { bytes: new Uint8Array(buf), mime };
  };

  const downloadableAttachments = attachments.filter(
    (a) => !a.hidden && (a.local || Boolean(a.textContent) || isSafeHref(a.url)),
  );
  const unavailableCount = attachments.length - downloadableAttachments.length;

  const extract = async () => {
    setBusy(true);
    clearLocalFiles();
    setChat([]);
    setAttachments([]);
    setHiddenNotice(false);
    setMeta({});
    setCopied(false);
    setNote('Extracting conversation & attachments…');
    try {
      const r = await fetch('/api/chat-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const data = (await r.json()) as {
        error?: string;
        platform?: string;
        title?: string;
        messages?: Msg[];
        attachments?: ChatAttachment[];
        hiddenAttachmentNotice?: boolean;
      };
      if (!r.ok || !data.messages?.length) {
        throw new Error(data.error || 'No readable messages found in that link.');
      }
      const atts = data.attachments ?? [];
      setChat(data.messages);
      setAttachments(atts);
      setHiddenNotice(Boolean(data.hiddenAttachmentNotice));
      setMeta({ platform: data.platform, title: data.title });

      const dlCount = atts.filter((a) => !a.hidden && (Boolean(a.textContent) || isSafeHref(a.url))).length;
      const hiddenCount = atts.filter((a) => a.hidden).length;
      const label = [data.platform, data.title].filter(Boolean).join(' · ');
      const attPart =
        dlCount > 0 && hiddenCount > 0
          ? ` with ${dlCount} downloadable and ${hiddenCount} hidden attachment(s)`
          : dlCount > 0
            ? ` and ${dlCount} downloadable attachment(s)`
            : hiddenCount > 0
              ? ` (${hiddenCount} attachment notice(s) hidden by platform)`
              : '';
      setNote(`Extracted ${data.messages.length} message(s)${attPart}${label ? ` from ${label}` : ''}.`);
    } catch (e) {
      setNote(e instanceof Error ? e.message : 'Extraction failed.');
    } finally {
      setBusy(false);
    }
  };

  const usePasted = () => {
    const parsed = parsePastedTranscript(pasted);
    clearLocalFiles();
    setChat(parsed);
    setAttachments([]);
    setHiddenNotice(false);
    setMeta({ platform: 'Pasted transcript' });
    setCopied(false);
    setNote(
      parsed.length > 1
        ? `Parsed ${parsed.length} message turn(s) from pasted text.`
        : 'Loaded pasted text.',
    );
  };

  const pasteFromClipboard = async () => {
    const clip = await readClipboardText();
    if (!clip || !clip.trim()) {
      setNote('Clipboard is empty or blocked. Press Ctrl+V (or long-press Paste) inside the box below.');
      return;
    }
    setPasted(clip);
    const parsed = parsePastedTranscript(clip);
    clearLocalFiles();
    setChat(parsed);
    setAttachments([]);
    setHiddenNotice(false);
    setMeta({ platform: 'Pasted chat' });
    setCopied(false);
    setNote(
      parsed.length > 1
        ? `Pasted & loaded ${parsed.length} message turn(s).`
        : 'Pasted & loaded chat text.',
    );
  };

  const handleDropFiles = (fileList: FileList | null) => {
    setDragging(false);
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    if (
      files.length === 1 &&
      /\.(json|txt)$/i.test(files[0].name) &&
      chat.length === 0
    ) {
      void handleImportSavedFile(files[0]);
      return;
    }
    handleAddLocalFiles(fileList);
  };

  const handleImportSavedFile = async (file: File) => {
    if (file.size > MAX_IMPORT_JSON_BYTES) {
      setNote('That file is too large to import (limit 15 MB).');
      return;
    }
    try {
      const raw = await file.text();
      clearLocalFiles();
      setCopied(false);

      let parsedJson: unknown = null;
      if (file.name.toLowerCase().endsWith('.json') || raw.trimStart().startsWith('{')) {
        try {
          parsedJson = JSON.parse(raw);
        } catch {
          parsedJson = null;
        }
      }

      if (parsedJson && typeof parsedJson === 'object' && Array.isArray((parsedJson as Record<string, unknown>).messages)) {
        const obj = parsedJson as Record<string, unknown>;
        const rawMessages = obj.messages as unknown[];
        const messages: Msg[] = [];
        const collectedAtts: ChatAttachment[] = [];
        const seenAtt = new Set<string>();

        const pushAtt = (att: ChatAttachment) => {
          const key = att.url ? `u:${att.url}` : `n:${att.name}:${att.messageIndex ?? -1}`;
          if (!seenAtt.has(key)) {
            seenAtt.add(key);
            collectedAtts.push(att);
          }
        };

        for (let i = 0; i < rawMessages.length; i += 1) {
          const m = rawMessages[i];
          if (!m || typeof m !== 'object') continue;
          const mo = m as Record<string, unknown>;
          const role =
            typeof mo.role === 'string' && mo.role.trim() ? mo.role.trim().slice(0, 40) : 'message';
          const text = typeof mo.text === 'string' ? mo.text : '';
          const msgAtts: ChatAttachment[] = [];
          if (Array.isArray(mo.attachments)) {
            for (const ra of mo.attachments) {
              const sa = sanitizeImportedAttachment(ra);
              if (sa) {
                sa.messageIndex = sa.messageIndex ?? i;
                msgAtts.push(sa);
                pushAtt(sa);
              }
            }
          }
          if (text.trim() || msgAtts.length > 0) {
            messages.push({ role, text, attachments: msgAtts.length ? msgAtts : undefined });
          }
        }

        if (Array.isArray(obj.attachments)) {
          for (const ra of obj.attachments) {
            const sa = sanitizeImportedAttachment(ra);
            if (sa) pushAtt(sa);
          }
        }

        if (!messages.length) {
          throw new Error('No readable messages found inside that JSON file.');
        }

        const platform =
          typeof obj.platform === 'string' && obj.platform.trim()
            ? obj.platform.trim().slice(0, 80)
            : 'Saved chat';
        const title =
          typeof obj.title === 'string' && obj.title.trim()
            ? obj.title.trim().slice(0, 140)
            : undefined;

        setChat(messages);
        setAttachments(collectedAtts);
        setMeta({ platform, title });
        setHiddenNotice(collectedAtts.some((a) => a.hidden));

        const missingUrls = collectedAtts.filter((a) => !a.hidden && !isSafeHref(a.url)).length;
        setNote(
          `Imported ${messages.length} message(s)` +
            (collectedAtts.length ? ` and ${collectedAtts.length} attachment(s)` : '') +
            ` from ${file.name}.` +
            (missingUrls > 0
              ? ' Use "+ Add local files" to bundle any files downloaded from your logged-in tab.'
              : ''),
        );
        return;
      }

      const parsed = parsePastedTranscript(raw);
      if (!parsed.length) {
        throw new Error('That file did not contain any readable text.');
      }
      setChat(parsed);
      setAttachments([]);
      setHiddenNotice(false);
      setMeta({ platform: 'Imported text', title: file.name.replace(/\.[^.]+$/, '') });
      setNote(`Imported ${parsed.length} message turn(s) from ${file.name}.`);
    } catch (e) {
      setNote(e instanceof Error ? e.message : 'Failed to import file.');
    } finally {
      if (importFileInputRef.current) importFileInputRef.current.value = '';
    }
  };

  const handleAddLocalFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const added: ChatAttachment[] = [];
    for (let i = 0; i < fileList.length; i += 1) {
      const file = fileList[i];
      const id = `local-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 8)}`;
      const kind = classifyLocalFile(file.name, file.type);
      localFilesRef.current.set(id, file);
      let previewUrl: string | undefined;
      if (kind === 'image' || kind === 'gif') {
        previewUrl = URL.createObjectURL(file);
        previewUrlsRef.current.add(previewUrl);
      }
      added.push({
        id,
        name: file.name,
        kind,
        mimeType: file.type || undefined,
        sizeBytes: file.size,
        local: true,
        previewUrl,
      });
    }
    setAttachments((prev) => [...prev, ...added]);
    setNote(
      `Added ${added.length} local file(s). Select "ZIP + Files" and click Download to bundle them with the chat.`,
    );
    if (attachFilesInputRef.current) attachFilesInputRef.current.value = '';
  };

  const removeLocalAttachment = (att: ChatAttachment) => {
    if (att.id) localFilesRef.current.delete(att.id);
    revokePreviewUrl(att.previewUrl);
    setAttachments((prev) => prev.filter((item) => item.id !== att.id));
  };

  const remove = () => {
    clearLocalFiles();
    if (importFileInputRef.current) importFileInputRef.current.value = '';
    if (attachFilesInputRef.current) attachFilesInputRef.current.value = '';
    setUrl('');
    setPasted('');
    setChat([]);
    setAttachments([]);
    setHiddenNotice(false);
    setMeta({});
    setNote('');
    setCopied(false);
  };

  const baseName = slugify(
    [meta.platform, meta.title].filter(Boolean).join(' ') || 'chat',
  );

  const save = (content: string, ext: string, mime: string) =>
    downloadFile(new TextEncoder().encode(content), `${baseName}.${ext}`, mime);

  const downloadAttachment = async (att: ChatAttachment) => {
    if (!att.local && !att.textContent && (!att.url || !isSafeHref(att.url))) return;
    try {
      setNote(`Downloading ${att.name}…`);
      const fetched = await fetchAttachmentBytes(att);
      if (!fetched) {
        if (!att.local && att.url?.startsWith('https://')) {
          const a = document.createElement('a');
          a.href = att.url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          document.body.appendChild(a);
          a.click();
          a.remove();
          setNote(`Opened ${att.name} in a new tab.`);
          return;
        }
        throw new Error(`Could not download ${att.name}.`);
      }
      downloadFile(fetched.bytes, att.name, fetched.mime);
      setNote(`Downloaded ${att.name}.`);
    } catch (e) {
      setNote(e instanceof Error ? e.message : `Failed to download ${att.name}.`);
    }
  };

  const saveZipBundle = async () => {
    setZipBusy(true);
    try {
      const zip = new JSZip();
      zip.file(`${baseName}.txt`, toTxt(chat, meta.title, meta.platform, attachments));
      zip.file(`${baseName}.md`, toMd(chat, meta.title, meta.platform, attachments));
      zip.file(`${baseName}.html`, toHtml(chat, meta.title, meta.platform, attachments));
      zip.file(
        `${baseName}.json`,
        JSON.stringify(
          {
            platform: meta.platform,
            title: meta.title,
            messages: chat,
            attachments: stripLocalFields(attachments),
          },
          null,
          2,
        ),
      );

      let savedCount = 0;
      const skipped: string[] = [];
      for (let i = 0; i < downloadableAttachments.length; i += 1) {
        const att = downloadableAttachments[i];
        setNote(`Packaging attachment ${i + 1}/${downloadableAttachments.length}: ${att.name}…`);
        const fetched = await fetchAttachmentBytes(att).catch(() => null);
        if (fetched) {
          zip.file(`attachments/${safeZipFilename(att.name, i)}`, fetched.bytes);
          savedCount += 1;
        } else {
          skipped.push(`${att.name} — ${att.url ?? 'unavailable'}`);
        }
      }
      if (skipped.length) {
        zip.file('attachments/README-skipped.txt', `These external files could not be fetched directly:\n\n${skipped.join('\n')}\n`);
      }
      const blob = await zip.generateAsync({ type: 'uint8array' });
      downloadFile(blob, `${baseName}-bundle.zip`, 'application/zip');
      setNote(
        `Saved ${baseName}-bundle.zip with chat exports${savedCount ? ` and ${savedCount} attachment file(s)` : ''}.`,
      );
    } catch (e) {
      setNote(e instanceof Error ? e.message : 'Failed to build ZIP bundle.');
    } finally {
      setZipBusy(false);
    }
  };

  const handleCopy = async () => {
    const ok = await copyText(toTxt(chat, meta.title, meta.platform, attachments));
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const formatOptions: Array<{ key: 'txt' | 'md' | 'json' | 'html' | 'pdf' | 'zip'; label: string }> = [
    { key: 'txt', label: 'TXT' },
    { key: 'md', label: 'Markdown' },
    { key: 'json', label: 'JSON' },
    { key: 'html', label: 'HTML' },
    { key: 'pdf', label: 'PDF' },
    { key: 'zip', label: downloadableAttachments.length > 0 ? 'ZIP + Files' : 'ZIP' },
  ];

  const activeFormatLabel = formatOptions.find((f) => f.key === selectedFormat)?.label ?? 'TXT';

  const downloadPdf = async () => {
    setPdfBusy(true);
    setNote('Generating PDF…');
    try {
      const resolvePdfAttachment = async (att: ChatAttachment): Promise<ChatPdfAttachment> => {
        const entry: ChatPdfAttachment = {
          name: att.name,
          kind: att.kind,
          sizeBytes: att.sizeBytes,
          url: isSafeHref(att.url) ? att.url : undefined,
          local: att.local,
          mimeType: att.mimeType,
        };
        if (!att.hidden && (att.kind === 'image' || att.kind === 'gif') && (att.local || isSafeHref(att.url))) {
          const fetched = await fetchAttachmentBytes(att).catch(() => null);
          if (fetched) {
            entry.bytes = fetched.bytes;
            entry.mimeType = fetched.mime;
          }
        }
        return entry;
      };

      const pdfMessages = await Promise.all(
        chat.map(async (m) => ({
          role: m.role,
          text: m.text,
          attachments: m.attachments?.length
            ? await Promise.all(m.attachments.map(resolvePdfAttachment))
            : undefined,
        })),
      );

      // Include local files and top-level attachments not already listed inside individual messages.
      const seenKeys = new Set<string>();
      for (const m of chat) {
        for (const a of m.attachments ?? []) {
          seenKeys.add(a.url ? `u:${a.url}` : `n:${a.name}`);
        }
      }
      const extraSource = attachments.filter((a) => {
        if (a.local) return true;
        const k = a.url ? `u:${a.url}` : `n:${a.name}`;
        if (seenKeys.has(k)) return false;
        seenKeys.add(k);
        return true;
      });
      const extraAttachments = await Promise.all(extraSource.map(resolvePdfAttachment));

      const pdfBytes = await buildChatPdf({
        title: meta.title,
        platform: meta.platform,
        messages: pdfMessages,
        extraAttachments,
      });
      downloadFile(pdfBytes, `${baseName}.pdf`, 'application/pdf');
      setNote(`Downloaded ${baseName}.pdf.`);
    } catch (e) {
      setNote(e instanceof Error ? e.message : 'Failed to generate PDF.');
    } finally {
      setPdfBusy(false);
    }
  };

  const handleDownload = async () => {
    if (!chat.length) return;
    switch (selectedFormat) {
      case 'txt':
        save(toTxt(chat, meta.title, meta.platform, attachments), 'txt', 'text/plain;charset=utf-8');
        setNote(`Downloaded ${baseName}.txt.`);
        return;
      case 'md':
        save(toMd(chat, meta.title, meta.platform, attachments), 'md', 'text/markdown;charset=utf-8');
        setNote(`Downloaded ${baseName}.md.`);
        return;
      case 'json':
        save(
          JSON.stringify(
            {
              platform: meta.platform,
              title: meta.title,
              messages: chat,
              attachments: stripLocalFields(attachments),
            },
            null,
            2,
          ),
          'json',
          'application/json;charset=utf-8',
        );
        setNote(`Downloaded ${baseName}.json.`);
        return;
      case 'html':
        save(toHtml(chat, meta.title, meta.platform, attachments), 'html', 'text/html;charset=utf-8');
        setNote(`Downloaded ${baseName}.html.`);
        return;
      case 'pdf':
        await downloadPdf();
        return;
      case 'zip':
        await saveZipBundle();
        return;
    }
  };

  return (
    <div className="fixed bottom-4 left-4 z-40 flex flex-col items-start gap-2">
      <input
        ref={importFileInputRef}
        type="file"
        accept=".json,.txt,application/json,text/plain"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportSavedFile(f);
        }}
      />
      <input
        ref={attachFilesInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => handleAddLocalFiles(e.target.files)}
      />
      {open && (
        <div
          className={`tv-surface p-3.5 space-y-2.5 w-[min(92vw,410px)] max-h-[82vh] overflow-auto text-xs shadow-xl transition-colors ${
            dragging ? 'ring-2 ring-[var(--accent)]' : ''
          }`}
          onDragOver={(e) => {
            e.preventDefault();
            if (!dragging) setDragging(true);
          }}
          onDragLeave={(e) => {
            if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
            setDragging(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            handleDropFiles(e.dataTransfer.files);
          }}
        >
          <div className="space-y-0.5">
            <div className="font-semibold text-[var(--text)]">Import an AI chat</div>
            <div className="text-[11px] text-[var(--text-subtle)] leading-snug">
              ChatGPT, Claude, Gemini, Grok, DeepSeek, Indus, Meta AI, Perplexity, Mistral, Copilot, Poe, Qwen, Kimi &amp; more.
            </div>
          </div>
          <input
            className="tv-input w-full"
            type="url"
            aria-label="Chat share link"
            placeholder="Paste a public share link (https://...)"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && url.trim() && !busy) void extract();
            }}
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="tv-btn-primary disabled:opacity-40"
              disabled={busy || !url.trim()}
              onClick={() => void extract()}
            >
              {busy ? 'Extracting…' : 'Extract chat'}
            </button>
            <button
              type="button"
              className="tv-btn-secondary disabled:opacity-40"
              disabled={busy || zipBusy || pdfBusy || (!url && !pasted && !chat.length)}
              onClick={remove}
            >
              Remove
            </button>
          </div>
          <button
            type="button"
            className="block underline text-left text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
            onClick={() => setBookmarkOpen(true)}
          >
            Private chat or missing files? Easy options
          </button>
          <textarea
            className="tv-input w-full h-20"
            aria-label="Copied chat text"
            placeholder="Or copy & paste your chat here (you can also drop PDFs, images, ZIPs, or saved chat files)"
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="tv-btn-secondary"
              onClick={() => void pasteFromClipboard()}
            >
              Paste
            </button>
            <button
              type="button"
              className="tv-btn-secondary disabled:opacity-40"
              disabled={!pasted.trim()}
              onClick={usePasted}
            >
              Use pasted text
            </button>
            <button
              type="button"
              className="tv-btn-secondary"
              onClick={() => importFileInputRef.current?.click()}
            >
              Import file
            </button>
          </div>
          {note && (
            <p role="status" className="leading-snug text-[var(--text-muted)]">
              {note}
            </p>
          )}
          {chat.length > 0 && (
            <>
              {(meta.title || meta.platform) && (
                <div className="text-[11px] font-medium text-[var(--text)] truncate">
                  {[meta.platform, meta.title].filter(Boolean).join(' — ')}
                </div>
              )}

              <div className="tv-surface-subtle p-2 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[11px] font-semibold text-[var(--text)]">
                    Attachments ({downloadableAttachments.length} ready
                    {unavailableCount > 0 ? `, ${unavailableCount} hidden/linked` : ''})
                  </div>
                  <button
                    type="button"
                    className="tv-btn-secondary px-2 py-0.5 text-[10px] shrink-0"
                    onClick={() => attachFilesInputRef.current?.click()}
                  >
                    + Add local files
                  </button>
                </div>
                {hiddenNotice && (
                  <div className="space-y-1.5 text-[11px] leading-snug text-[var(--warn)]">
                    <div>
                      This platform hides private uploaded files (PDFs, images, ZIPs, docs) from public share links. Save the original file from your chat and add it here (or drag &amp; drop it here) to bundle everything into ZIP + Files.
                    </div>
                    <div className="flex flex-wrap gap-3">
                      <button
                        type="button"
                        className="underline text-[var(--text)] font-medium cursor-pointer"
                        onClick={() => attachFilesInputRef.current?.click()}
                      >
                        + Add original files
                      </button>
                      <button
                        type="button"
                        className="underline text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
                        onClick={() => setBookmarkOpen(true)}
                      >
                        How to get hidden files
                      </button>
                    </div>
                  </div>
                )}
                {attachments.length > 0 ? (
                  <div className="space-y-1.5 max-h-36 overflow-auto">
                    {attachments.map((att, idx) => {
                      const canDownload = !att.hidden && (att.local || Boolean(att.textContent) || isSafeHref(att.url));
                      const thumbSrc = att.local ? att.previewUrl : isSafeHref(att.url) ? att.url : undefined;
                      return (
                        <div key={`${att.id ?? att.url ?? att.name}-${idx}`} className="flex items-center gap-2 text-[11px]">
                          {canDownload && thumbSrc && (att.kind === 'image' || att.kind === 'gif') && (
                            <img
                              src={thumbSrc}
                              alt={att.name}
                              loading="lazy"
                              className="w-9 h-9 object-cover rounded border border-[var(--border)] shrink-0"
                            />
                          )}
                          <span className="px-1.5 py-0.5 rounded bg-[var(--surface-3)] text-[10px] font-semibold shrink-0">
                            {kindBadge(att.kind)}
                          </span>
                          <span className="truncate flex-1 text-[var(--text)]" title={att.name}>
                            {att.name}
                            {att.sizeBytes ? ` (${formatSize(att.sizeBytes)})` : ''}
                            {att.local ? ' · local' : ''}
                          </span>
                          {canDownload && (
                            <button
                              type="button"
                              className="tv-btn-secondary px-2 py-0.5 text-[10px] shrink-0"
                              onClick={() => void downloadAttachment(att)}
                            >
                              Save
                            </button>
                          )}
                          {att.local && (
                            <button
                              type="button"
                              aria-label={`Remove ${att.name}`}
                              className="px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer shrink-0"
                              onClick={() => removeLocalAttachment(att)}
                            >
                              ×
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : !hiddenNotice ? (
                  <div className="text-[11px] text-[var(--text-subtle)]">
                    No files exposed on this link. You can attach original PDFs, images, ZIPs, videos, or docs to bundle them into ZIP + Files.
                  </div>
                ) : null}
              </div>

              <pre className="tv-surface-subtle p-2 max-h-40 overflow-auto whitespace-pre-wrap break-words text-[11px] leading-relaxed text-[var(--text)]">
                {toTxt(chat, meta.title, meta.platform, attachments)}
              </pre>
              <div className="space-y-2">
                <div className="text-[11px] font-medium text-[var(--text-muted)]">Select export format</div>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Export format">
                  {formatOptions.map((opt) => {
                    const active = selectedFormat === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        aria-pressed={active}
                        className={`px-2.5 py-1 rounded border text-[11px] font-medium cursor-pointer transition-colors ${
                          active
                            ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent-text)]'
                            : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text)] hover:bg-[var(--surface-2)]'
                        }`}
                        onClick={() => setSelectedFormat(opt.key)}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="tv-btn-primary disabled:opacity-40"
                    disabled={zipBusy || pdfBusy}
                    onClick={() => void handleDownload()}
                  >
                    {zipBusy ? 'Zipping…' : pdfBusy ? 'Creating PDF…' : `Download ${activeFormatLabel}`}
                  </button>
                  <button type="button" className="tv-btn-secondary" onClick={() => void handleCopy()}>
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
      <button type="button" className="tv-btn-primary text-xs shadow-lg" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? 'Close' : 'Import chat'}
      </button>
      <SaveChatBookmarkModal
        open={bookmarkOpen}
        onClose={() => setBookmarkOpen(false)}
        onPasteFromClipboard={() => void pasteFromClipboard()}
        onPickLocalFiles={() => attachFilesInputRef.current?.click()}
        onPickSavedFile={() => importFileInputRef.current?.click()}
      />
    </div>
  );
}
