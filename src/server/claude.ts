import {
  classifyAttachment,
  dedupeAttachments,
  extractMarkdownAttachments,
  filenameFromAttachment,
  sanitizeAttachmentUrl,
  type ChatAttachment,
} from './chatAttachments';
import { BROWSER_FETCH_HEADERS, type ChatMessage, type ParsedChat } from './chatgpt';

const MAX_TEXT_ATTACHMENT_BYTES = 2 * 1024 * 1024;

export function extractClaudeShareId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host !== 'claude.ai' && !host.endsWith('.claude.ai')) return null;
    const match = u.pathname.match(/^\/share\/([0-9a-f-]{8,64})\/?$/i);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

function extFromMime(mime?: string): string {
  const m = (mime ?? '').toLowerCase();
  if (m.includes('html')) return 'html';
  if (m.includes('svg')) return 'svg';
  if (m.includes('markdown')) return 'md';
  if (m.includes('json')) return 'json';
  if (m.includes('csv')) return 'csv';
  if (m.includes('xml')) return 'xml';
  if (m.includes('python')) return 'py';
  if (m.includes('javascript')) return 'js';
  if (m.includes('typescript') || m.includes('react')) return 'tsx';
  if (m.includes('css')) return 'css';
  if (m.includes('mermaid')) return 'mmd';
  return 'txt';
}

function resolveClaudeUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('/')) {
    return sanitizeAttachmentUrl(`https://claude.ai${trimmed}`);
  }
  return sanitizeAttachmentUrl(trimmed);
}

function safeFileNameWithExt(rawName: string, mime?: string): string {
  const cleaned = rawName.replace(/[\r\n\t/\\]+/g, ' ').trim().slice(0, 120) || 'artifact';
  if (/\.[a-z0-9]{1,8}$/i.test(cleaned)) return cleaned;
  return `${cleaned}.${extFromMime(mime)}`;
}

function extractInlineArtifacts(text: string, messageIndex: number): ChatAttachment[] {
  const out: ChatAttachment[] = [];
  if (!text.includes('<antartifact') && !text.includes('<antArtifact')) return out;
  const re = /<antartifact\b([^>]*)>([\s\S]*?)<\/antartifact>/gi;
  let idx = 0;
  for (const m of text.matchAll(re)) {
    const attrs = m[1] ?? '';
    const body = (m[2] ?? '').trim();
    if (!body || body.length > MAX_TEXT_ATTACHMENT_BYTES) continue;
    idx += 1;
    const titleMatch = attrs.match(/\btitle\s*=\s*["']([^"']+)["']/i);
    const typeMatch = attrs.match(/\btype\s*=\s*["']([^"']+)["']/i);
    const langMatch = attrs.match(/\blanguage\s*=\s*["']([^"']+)["']/i);
    const mime = typeMatch?.[1] || (langMatch?.[1] ? `text/${langMatch[1]}` : 'text/plain');
    const name = safeFileNameWithExt(titleMatch?.[1] || `artifact-${idx}`, mime);
    const kind = classifyAttachment(undefined, name, mime);
    out.push({
      name,
      kind: kind === 'file' ? 'document' : kind,
      mimeType: mime,
      sizeBytes: Buffer.byteLength(body, 'utf8'),
      textContent: body,
      messageIndex,
      sourceLabel: 'artifact',
    });
  }
  return out;
}

function extractClaudeMessageAttachments(
  msg: Record<string, any>,
  messageIndex: number,
  viewerCanAccessFiles: boolean,
): { attachments: ChatAttachment[]; hasHidden: boolean } {
  const out: ChatAttachment[] = [];
  let visibleFileCount = 0;
  let visibleImageCount = 0;

  // 1. Uploaded text/code attachments (Claude includes extracted_content when shared publicly)
  if (Array.isArray(msg.attachments)) {
    for (const att of msg.attachments) {
      if (!att || typeof att !== 'object') continue;
      const rawName = att.file_name ?? att.fileName ?? att.name ?? att.title;
      const mimeType =
        typeof att.file_type === 'string'
          ? att.file_type
          : typeof att.mime_type === 'string'
            ? att.mime_type
            : undefined;
      const url = resolveClaudeUrl(
        att.download_url ?? att.downloadUrl ?? att.signed_url ?? att.file_url ?? att.url,
      );
      const extracted =
        typeof att.extracted_content === 'string' && att.extracted_content.length > 0
          ? att.extracted_content
          : undefined;
      const safeText =
        extracted && Buffer.byteLength(extracted, 'utf8') <= MAX_TEXT_ATTACHMENT_BYTES
          ? extracted
          : undefined;
      const sizeVal = Number(att.file_size ?? att.fileSize ?? att.size);
      const sizeBytes =
        Number.isFinite(sizeVal) && sizeVal > 0
          ? sizeVal
          : safeText
            ? Buffer.byteLength(safeText, 'utf8')
            : undefined;
      const kind = classifyAttachment(url, typeof rawName === 'string' ? rawName : undefined, mimeType);
      const name = filenameFromAttachment(url, typeof rawName === 'string' ? rawName : undefined, kind);

      out.push({
        id: typeof att.id === 'string' ? att.id : undefined,
        name,
        kind: kind === 'file' && safeText ? 'document' : kind,
        mimeType: mimeType || (safeText ? 'text/plain;charset=utf-8' : undefined),
        sizeBytes,
        url,
        textContent: safeText,
        hidden: !url && !safeText,
        messageIndex,
        sourceLabel: safeText ? 'extracted text attachment' : url ? 'attachment' : 'metadata only',
      });
      if (kind === 'image' || kind === 'gif') visibleImageCount += 1;
      else visibleFileCount += 1;
    }
  }

  // 2. Binary file uploads (files / files_v2) when exposed by the snapshot
  const fileLists = [msg.files, msg.files_v2];
  for (const list of fileLists) {
    if (!Array.isArray(list)) continue;
    for (const f of list) {
      if (!f || typeof f !== 'object') continue;
      const rawName = f.file_name ?? f.fileName ?? f.name ?? f.title;
      const mimeType =
        typeof f.file_type === 'string'
          ? f.file_type
          : typeof f.mime_type === 'string'
            ? f.mime_type
            : typeof f.content_type === 'string'
              ? f.content_type
              : undefined;
      const url = resolveClaudeUrl(
        f.download_url ??
          f.downloadUrl ??
          f.signed_url ??
          f.preview_url ??
          f.thumbnail_url ??
          f.file_url ??
          f.url ??
          f.asset?.url,
      );
      const sizeVal = Number(f.file_size ?? f.fileSize ?? f.size);
      const sizeBytes = Number.isFinite(sizeVal) && sizeVal > 0 ? sizeVal : undefined;
      const kind = classifyAttachment(url, typeof rawName === 'string' ? rawName : undefined, mimeType);
      const name = filenameFromAttachment(url, typeof rawName === 'string' ? rawName : undefined, kind);

      out.push({
        id: typeof f.file_uuid === 'string' ? f.file_uuid : typeof f.id === 'string' ? f.id : undefined,
        name,
        kind,
        mimeType,
        sizeBytes,
        url,
        hidden: !url,
        messageIndex,
        sourceLabel: url ? 'file' : 'hidden by platform',
      });
      if (kind === 'image' || kind === 'gif') visibleImageCount += 1;
      else visibleFileCount += 1;
    }
  }

  // 3. present_files tool results (Claude outputs generated in sandbox)
  if (Array.isArray(msg.content)) {
    for (const block of msg.content) {
      if (!block || typeof block !== 'object') continue;
      if (block.type === 'tool_result' && block.name === 'present_files' && Array.isArray(block.content)) {
        for (const item of block.content) {
          if (!item || typeof item !== 'object') continue;
          const filePath = typeof item.file_path === 'string' ? item.file_path : '';
          const baseFromPath = filePath.split('/').filter(Boolean).pop();
          const mimeType = typeof item.mime_type === 'string' ? item.mime_type : undefined;
          const rawName = baseFromPath || (typeof item.name === 'string' ? item.name : undefined);
          const url = resolveClaudeUrl(item.download_url ?? item.url ?? item.signed_url);
          if (!rawName && !url) continue;
          const kind = classifyAttachment(url, rawName, mimeType);
          out.push({
            name: filenameFromAttachment(url, rawName, kind),
            kind,
            mimeType,
            url,
            hidden: !url,
            messageIndex,
            sourceLabel: url ? 'generated file' : 'generated file (not included in public share)',
          });
        }
      }
      if (block.type === 'image' && block.source && typeof block.source === 'object') {
        const src = block.source as Record<string, unknown>;
        if (src.type === 'url') {
          const url = resolveClaudeUrl(src.url);
          if (url) {
            out.push({
              name: filenameFromAttachment(url, undefined, 'image'),
              kind: classifyAttachment(url),
              url,
              messageIndex,
              sourceLabel: 'image',
            });
            visibleImageCount += 1;
          }
        }
      }
    }
  }

  // 4. Report exact count of files/images omitted by Claude on public shares
  const fileCount = Number(msg.file_count ?? 0);
  const imageCount = Number(msg.image_count ?? 0);
  const hiddenFiles = Math.max(0, (Number.isFinite(fileCount) ? fileCount : 0) - visibleFileCount);
  const hiddenImages = Math.max(0, (Number.isFinite(imageCount) ? imageCount : 0) - visibleImageCount);
  let hasHidden = out.some((a) => a.hidden);

  if (hiddenFiles > 0) {
    hasHidden = true;
    out.push({
      name: `${hiddenFiles} uploaded file${hiddenFiles === 1 ? '' : 's'} hidden by Claude${viewerCanAccessFiles ? '' : ' (not shared publicly)'}`,
      kind: 'hidden',
      hidden: true,
      messageIndex,
      sourceLabel: 'hidden by platform',
    });
  }
  if (hiddenImages > 0) {
    hasHidden = true;
    out.push({
      name: `${hiddenImages} uploaded image${hiddenImages === 1 ? '' : 's'} hidden by Claude${viewerCanAccessFiles ? '' : ' (not shared publicly)'}`,
      kind: 'hidden',
      hidden: true,
      messageIndex,
      sourceLabel: 'hidden by platform',
    });
  }

  return { attachments: dedupeAttachments(out), hasHidden };
}

function extractMessageText(msg: Record<string, any>): string {
  if (Array.isArray(msg.content) && msg.content.length > 0) {
    const parts: string[] = [];
    for (const block of msg.content) {
      if (!block || typeof block !== 'object') continue;
      if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
        parts.push(block.text.trim());
      }
    }
    if (parts.length > 0) return parts.join('\n\n');
  }
  if (typeof msg.text === 'string' && msg.text.trim()) {
    return msg.text.trim();
  }
  return '';
}

function parseClaudeSnapshot(data: Record<string, any>): ParsedChat | null {
  const rawMessages = Array.isArray(data?.chat_messages) ? data.chat_messages : [];
  if (!rawMessages.length) return null;

  const viewerCanAccessFiles = Boolean(data?.viewer_can_access_files);
  const messages: ChatMessage[] = [];
  let hiddenNotice = false;

  for (const rawMsg of rawMessages) {
    if (!rawMsg || typeof rawMsg !== 'object') continue;
    const sender = String(rawMsg.sender ?? rawMsg.role ?? '').toLowerCase();
    const role = sender === 'human' || sender === 'user' ? 'user' : 'assistant';
    const text = extractMessageText(rawMsg);

    const { attachments: msgAtts, hasHidden } = extractClaudeMessageAttachments(
      rawMsg,
      messages.length,
      viewerCanAccessFiles,
    );
    const mdAtts = extractMarkdownAttachments(text, 'https://claude.ai', messages.length);
    const artifactAtts = extractInlineArtifacts(text, messages.length);
    const combined = dedupeAttachments([...msgAtts, ...mdAtts, ...artifactAtts]);

    if (hasHidden) hiddenNotice = true;
    if (text || combined.length) {
      messages.push({
        role,
        text: text || `[${combined.map((a) => a.name).join(', ')}]`,
        attachments: combined.length ? combined : undefined,
      });
    }
  }

  // Top-level working_documents (when Claude exposes generated docs in the snapshot)
  const workingAtts: ChatAttachment[] = [];
  if (Array.isArray(data?.working_documents)) {
    for (const docItem of data.working_documents) {
      if (!docItem || typeof docItem !== 'object') continue;
      const url = resolveClaudeUrl(docItem.download_url ?? docItem.url ?? docItem.signed_url);
      const rawContent =
        typeof docItem.content === 'string'
          ? docItem.content
          : typeof docItem.text === 'string'
            ? docItem.text
            : undefined;
      const safeText =
        rawContent && Buffer.byteLength(rawContent, 'utf8') <= MAX_TEXT_ATTACHMENT_BYTES
          ? rawContent
          : undefined;
      const mimeType = typeof docItem.mime_type === 'string' ? docItem.mime_type : undefined;
      const rawName = docItem.file_name ?? docItem.title ?? docItem.name;
      if (!rawName && !url && !safeText) continue;
      const kind = classifyAttachment(url, typeof rawName === 'string' ? rawName : undefined, mimeType);
      workingAtts.push({
        name: filenameFromAttachment(url, typeof rawName === 'string' ? rawName : undefined, kind),
        kind: kind === 'file' && safeText ? 'document' : kind,
        mimeType: mimeType || (safeText ? 'text/plain;charset=utf-8' : undefined),
        sizeBytes: safeText ? Buffer.byteLength(safeText, 'utf8') : undefined,
        url,
        textContent: safeText,
        hidden: !url && !safeText,
        sourceLabel: url || safeText ? 'document' : 'document metadata only',
      });
    }
  }

  if (!messages.length) return null;
  const allAtts = dedupeAttachments([
    ...messages.flatMap((m) => m.attachments ?? []),
    ...workingAtts,
  ]);
  const title =
    typeof data.snapshot_name === 'string' && data.snapshot_name.trim()
      ? data.snapshot_name.trim()
      : typeof data.name === 'string' && data.name.trim()
        ? data.name.trim()
        : undefined;

  return {
    platform: 'Claude',
    title,
    messages,
    attachments: allAtts.length ? allAtts : undefined,
    hiddenAttachmentNotice: hiddenNotice || allAtts.some((a) => a.hidden) || undefined,
  };
}

/** Read a public Claude share link directly via Claude's chat_snapshots JSON endpoint (fast & structured). */
export async function readClaudeShare(rawUrl: string): Promise<ParsedChat | null> {
  const shareId = extractClaudeShareId(rawUrl);
  if (!shareId) return null;

  const endpoint = `https://claude.ai/api/chat_snapshots/${encodeURIComponent(shareId)}`;
  const res = await fetch(endpoint, {
    headers: {
      ...BROWSER_FETCH_HEADERS,
      Accept: 'application/json',
    },
    redirect: 'manual',
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return null;
  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  if (!contentType.includes('application/json')) return null;

  const data = (await res.json()) as Record<string, any>;
  return parseClaudeSnapshot(data);
}
