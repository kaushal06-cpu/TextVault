import * as cheerio from 'cheerio';
import {
  classifyAttachment,
  dedupeAttachments,
  extractDomAttachments,
  extractMarkdownAttachments,
  filenameFromAttachment,
  sanitizeAttachmentUrl,
  type ChatAttachment,
} from './chatAttachments';

export interface ChatMessage {
  role: string;
  text: string;
  attachments?: ChatAttachment[];
}

export interface ParsedChat {
  title?: string;
  platform?: string;
  messages: ChatMessage[];
  attachments?: ChatAttachment[];
  hiddenAttachmentNotice?: boolean;
}

export const BROWSER_FETCH_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
  'Sec-Fetch-User': '?1',
  'Upgrade-Insecure-Requests': '1',
};

function cleanRole(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const r = raw.trim().toLowerCase();
  if (r === 'user' || r === 'human') return 'user';
  if (r === 'assistant' || r === 'model' || r === 'ai' || r === 'bot') return 'assistant';
  return null;
}

function parseMetaAttachmentEntry(entry: unknown, messageIndex: number): ChatAttachment | null {
  if (typeof entry === 'string') {
    const url = sanitizeAttachmentUrl(entry, 'https://chatgpt.com');
    if (!url) return null;
    const kind = classifyAttachment(url);
    return {
      name: filenameFromAttachment(url, undefined, kind),
      kind,
      url,
      messageIndex,
      sourceLabel: 'attachment',
    };
  }
  if (!entry || typeof entry !== 'object') return null;
  const obj = entry as Record<string, unknown>;
  const rawUrl =
    obj.url ??
    obj.download_url ??
    obj.downloadUrl ??
    obj.file_url ??
    obj.fileUrl ??
    obj.src ??
    obj.image_url ??
    obj.imageUrl ??
    obj.media_url ??
    obj.mediaUrl ??
    obj.preview_url ??
    obj.previewUrl ??
    obj.thumbnail_url ??
    obj.thumbnailUrl ??
    obj.cdn_url ??
    obj.cdnUrl ??
    obj.href ??
    obj.sanitized_url ??
    obj.sanitizedUrl;
  const url = sanitizeAttachmentUrl(rawUrl, 'https://chatgpt.com');
  const nameRaw =
    (typeof obj.name === 'string' && obj.name) ||
    (typeof obj.file_name === 'string' && obj.file_name) ||
    (typeof obj.fileName === 'string' && obj.fileName) ||
    (typeof obj.title === 'string' && obj.title) ||
    (typeof obj.alt === 'string' && obj.alt) ||
    undefined;
  const mimeType =
    (typeof obj.mime_type === 'string' && obj.mime_type) ||
    (typeof obj.mimeType === 'string' && obj.mimeType) ||
    (typeof obj.content_type === 'string' && obj.content_type) ||
    (typeof obj.contentType === 'string' && obj.contentType) ||
    undefined;
  const sizeVal = Number(obj.size ?? obj.file_size ?? obj.fileSize);
  const sizeBytes = Number.isFinite(sizeVal) && sizeVal > 0 ? sizeVal : undefined;

  if (!url && !nameRaw && !mimeType) return null;
  const kind = classifyAttachment(url, nameRaw, mimeType);
  return {
    id: typeof obj.id === 'string' ? obj.id : undefined,
    name: filenameFromAttachment(url, nameRaw, kind),
    kind,
    mimeType,
    sizeBytes,
    url,
    hidden: !url,
    messageIndex,
    sourceLabel: url ? 'attachment' : 'metadata only (file URL not exposed in public share)',
  };
}

function extractAttachmentsFromMessageObj(m: any, messageIndex: number): ChatAttachment[] {
  const out: ChatAttachment[] = [];
  const lists = [
    m?.attachments,
    m?.fileAttachments,
    m?.file_attachments,
    m?.files,
    m?.images,
    m?.image_results,
    m?.content?.images,
    m?.metadata?.attachments,
    m?.metadata?.file_attachments,
    m?.metadata?.content_references,
  ];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (item && typeof item === 'object') {
        const refType = String((item as Record<string, unknown>).type ?? '').toLowerCase();
        // Skip plain text citation pills unless they look like file/image references
        if (refType === 'webpage' || refType === 'grouped_webpages' || refType === 'search_result_group') {
          continue;
        }
      }
      const parsed = parseMetaAttachmentEntry(item, messageIndex);
      if (parsed) out.push(parsed);
    }
  }
  const parts = Array.isArray(m?.content?.parts) ? m.content.parts : [];
  for (const part of parts) {
    if (!part || typeof part !== 'object') continue;
    const obj = part as Record<string, unknown>;
    const ct = String(obj.content_type ?? obj.type ?? '').toLowerCase();
    if (
      ct === 'image_asset_pointer' ||
      ct === 'file_asset_pointer' ||
      ct === 'audio_asset_pointer' ||
      ct === 'video_asset_pointer' ||
      ct === 'image'
    ) {
      const meta = (obj.metadata && typeof obj.metadata === 'object' ? obj.metadata : {}) as Record<string, unknown>;
      const url = sanitizeAttachmentUrl(
        obj.url ?? obj.download_url ?? obj.sanitized_url ?? meta.sanitized_url ?? meta.url ?? meta.download_url,
        'https://chatgpt.com',
      );
      const dalle = meta.dalle && typeof meta.dalle === 'object' ? (meta.dalle as Record<string, unknown>) : undefined;
      const defaultKind = ct.startsWith('video')
        ? 'video'
        : ct.startsWith('audio')
          ? 'audio'
          : ct.startsWith('file')
            ? 'file'
            : 'image';
      const name =
        (typeof meta.name === 'string' && meta.name) ||
        (typeof meta.file_name === 'string' && meta.file_name) ||
        (typeof dalle?.prompt === 'string' && `dalle-${dalle.prompt.slice(0, 40)}.png`) ||
        undefined;
      const mimeType = typeof meta.mime_type === 'string' ? meta.mime_type : undefined;
      const kind = classifyAttachment(url, name, mimeType);
      const resolvedKind = kind === 'file' ? defaultKind : kind;
      out.push({
        name: filenameFromAttachment(url, name, resolvedKind),
        kind: resolvedKind,
        mimeType: mimeType || (resolvedKind === 'image' ? 'image/png' : undefined),
        sizeBytes: Number.isFinite(Number(obj.size_bytes)) && Number(obj.size_bytes) > 0 ? Number(obj.size_bytes) : undefined,
        url,
        hidden: !url,
        messageIndex,
        sourceLabel: url ? resolvedKind : `${resolvedKind} metadata only (not exposed in public share)`,
      });
    } else {
      const parsed = parseMetaAttachmentEntry(obj, messageIndex);
      if (parsed) out.push(parsed);
    }
  }
  return dedupeAttachments(out);
}

function contentToText(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object') {
          const obj = part as Record<string, unknown>;
          if (typeof obj.text === 'string') return obj.text;
          if (typeof obj.content === 'string') return obj.content;
          if (obj.content_type === 'image_asset_pointer' || obj.type === 'image') return '[image attachment]';
          return '[attachment]';
        }
        return '';
      })
      .filter(Boolean)
      .join('\n')
      .trim();
  }
  if (content && typeof content === 'object') {
    const obj = content as Record<string, unknown>;
    if (Array.isArray(obj.parts)) return contentToText(obj.parts);
    if (typeof obj.text === 'string') return obj.text.trim();
    if (typeof obj.content === 'string') return obj.content.trim();
  }
  return '';
}

function finalizeParsed(title: string | undefined, messages: ChatMessage[]): ParsedChat | null {
  if (!messages.length) return null;
  const allAtts = dedupeAttachments(messages.flatMap((m) => m.attachments ?? []));
  const hiddenAttachmentNotice = allAtts.some((a) => a.hidden);
  return {
    title,
    platform: 'ChatGPT',
    messages,
    attachments: allAtts.length ? allAtts : undefined,
    hiddenAttachmentNotice: hiddenAttachmentNotice || undefined,
  };
}

function buildMessageFromNode(m: any, index: number): ChatMessage | null {
  const role = cleanRole(m?.author?.role ?? m?.role);
  if (!role || m?.metadata?.is_visually_hidden_from_conversation) return null;
  if (m?.recipient && m.recipient !== 'all') return null;
  if (m?.content?.content_type && !['text', 'multimodal_text'].includes(m.content.content_type)) return null;

  const text = contentToText(m?.content?.parts ?? m?.content ?? m?.text);
  const metaAtts = extractAttachmentsFromMessageObj(m, index);
  const mdAtts = extractMarkdownAttachments(text, 'https://chatgpt.com', index);
  const attachments = dedupeAttachments([...metaAtts, ...mdAtts]);

  if (!text && !attachments.length) return null;
  return {
    role,
    text: text || `[${attachments.map((a) => a.name).join(', ')}]`,
    attachments: attachments.length ? attachments : undefined,
  };
}

function extractMessagesFromMapping(mapping: Record<string, any>, currentNode?: string): ChatMessage[] {
  const orderedNodes: any[] = [];
  if (currentNode && mapping[currentNode]) {
    let cursor: string | null | undefined = currentNode;
    const seen = new Set<string>();
    while (cursor && mapping[cursor] && !seen.has(cursor)) {
      seen.add(cursor);
      orderedNodes.push(mapping[cursor]);
      cursor = mapping[cursor].parent;
    }
    orderedNodes.reverse();
  } else {
    orderedNodes.push(...Object.values(mapping));
  }

  const out: ChatMessage[] = [];
  for (const node of orderedNodes) {
    const built = buildMessageFromNode(node?.message, out.length);
    if (built) out.push(built);
  }
  return out;
}

function extractFromLinearConversation(chain: any[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const entry of chain) {
    const built = buildMessageFromNode(entry?.message ?? entry, out.length);
    if (built) out.push(built);
  }
  return out;
}

function extractOctaneFrameAttachments($: cheerio.CheerioAPI): Map<string, ChatAttachment[]> {
  const map = new Map<string, ChatAttachment[]>();
  const raw = $('script#octane-conversation-transcript').html();
  if (!raw) return map;
  try {
    const data = JSON.parse(raw) as Record<string, any>;
    const rows = Array.isArray(data?.rows) ? data.rows : [];
    rows.forEach((row: any, idx: number) => {
      const frame = row?.frame;
      if (!frame || typeof frame !== 'object') return;
      const key = typeof frame.id === 'string' ? frame.id : typeof row?.key === 'string' ? row.key : '';
      const atts = extractAttachmentsFromMessageObj(frame, idx);
      if (key && atts.length) map.set(key, atts);
    });
  } catch {
    // ignore
  }
  return map;
}

function parseOctaneMobileData($: cheerio.CheerioAPI): ParsedChat | null {
  const raw = $('script#__WEB_MOBILE_DATA__').html();
  if (!raw) return null;
  try {
    const frameAttsById = extractOctaneFrameAttachments($);
    const data = JSON.parse(raw) as Record<string, any>;
    const conv = data?.conversation;
    const rawMsgs = Array.isArray(conv?.messages) ? conv.messages : [];
    const messages: ChatMessage[] = [];
    for (const m of rawMsgs) {
      const role = cleanRole(m?.role ?? m?.author?.role);
      if (!role) continue;
      const text = contentToText(m?.content ?? m?.text ?? m?.parts);
      const id = typeof m?.id === 'string' ? m.id : '';
      const frameAtts = id ? frameAttsById.get(id) ?? [] : [];
      const ownAtts = extractAttachmentsFromMessageObj(m, messages.length);
      const mdAtts = extractMarkdownAttachments(text, 'https://chatgpt.com', messages.length);
      let htmlAtts: ChatAttachment[] = [];
      if (typeof m?.renderedHtml === 'string' && /<(?:img|video|audio|a)\b/i.test(m.renderedHtml)) {
        const $frag = cheerio.load(`<div id="msg-frag">${m.renderedHtml}</div>`);
        const fragRoot = $frag('#msg-frag')[0];
        if (fragRoot && fragRoot.type === 'tag') {
          htmlAtts = extractDomAttachments($frag, fragRoot, 'https://chatgpt.com', messages.length);
        }
      }
      const attachments = dedupeAttachments([...ownAtts, ...frameAtts, ...mdAtts, ...htmlAtts]);
      if (text || attachments.length) {
        messages.push({
          role,
          text: text || `[${attachments.map((a) => a.name).join(', ')}]`,
          attachments: attachments.length ? attachments : undefined,
        });
      }
    }
    const title = typeof conv?.title === 'string' && conv.title.trim() ? conv.title.trim() : undefined;
    return finalizeParsed(title, messages);
  } catch {
    return null;
  }
}

function parseOctaneTranscript($: cheerio.CheerioAPI): ParsedChat | null {
  const raw = $('script#octane-conversation-transcript').html();
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Record<string, any>;
    const rows = Array.isArray(data?.rows) ? data.rows : [];
    const messages: ChatMessage[] = [];
    for (const row of rows) {
      const frame = row?.frame;
      if (!frame || typeof frame !== 'object') continue;
      const role = cleanRole(frame.role);
      if (!role) continue;
      const text = contentToText(frame.text ?? frame.content ?? frame.markdown);
      const metaAtts = extractAttachmentsFromMessageObj(frame, messages.length);
      const mdAtts = extractMarkdownAttachments(text, 'https://chatgpt.com', messages.length);
      const attachments = dedupeAttachments([...metaAtts, ...mdAtts]);
      if (text || attachments.length) {
        messages.push({
          role,
          text: text || `[${attachments.map((a) => a.name).join(', ')}]`,
          attachments: attachments.length ? attachments : undefined,
        });
      }
    }
    return finalizeParsed(undefined, messages);
  } catch {
    return null;
  }
}

function parseReactRouterStream(html: string): ParsedChat | null {
  let stream = '';
  for (const m of html.matchAll(/streamController\.enqueue\(("[^"\\]*(?:\\.[^"\\]*)*")\)/g)) {
    try {
      stream += JSON.parse(m[1]);
    } catch {
      // Skip malformed stream chunk
    }
  }
  if (!stream) return null;

  try {
    const firstLine = stream.split('\n').find((line) => line.trim().startsWith('['));
    if (!firstLine) return null;
    const table: any[] = JSON.parse(firstLine);
    const memo = new Map<number, any>();
    let chain: any[] = [];
    let title: string | undefined;

    const get = (i: number): any => {
      if (typeof i !== 'number' || i < 0 || i >= table.length) return null;
      if (memo.has(i)) return memo.get(i);
      const v = table[i];
      if (!v || typeof v !== 'object') return v;
      const out: any = Array.isArray(v) ? [] : {};
      memo.set(i, out);
      if (!Array.isArray(v)) {
        for (const [k, x] of Object.entries(v)) {
          const keyIdx = Number(k.slice(1));
          const key = Number.isInteger(keyIdx) ? table[keyIdx] : k;
          if (typeof key === 'string') {
            out[key] = get(x as number);
          }
        }
        if (Array.isArray(out.linear_conversation) && out.linear_conversation.length > chain.length) {
          chain = out.linear_conversation;
        }
        if (!title && typeof out.title === 'string' && out.title.trim() && Array.isArray(out.linear_conversation)) {
          title = out.title.trim();
        }
      } else if (typeof v[0] !== 'string') {
        for (const x of v) out.push(get(x));
      }
      return out;
    };

    get(0);
    return finalizeParsed(title, extractFromLinearConversation(chain));
  } catch {
    return null;
  }
}

function parseNextData($: cheerio.CheerioAPI): ParsedChat | null {
  const raw = $('script#__NEXT_DATA__').html();
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Record<string, any>;
    const serverData = data?.props?.pageProps?.serverResponse?.data;
    if (!serverData || typeof serverData !== 'object') return null;
    const title = typeof serverData.title === 'string' && serverData.title.trim() ? serverData.title.trim() : undefined;
    if (Array.isArray(serverData.linear_conversation)) {
      const parsed = finalizeParsed(title, extractFromLinearConversation(serverData.linear_conversation));
      if (parsed) return parsed;
    }
    if (serverData.mapping && typeof serverData.mapping === 'object') {
      const parsed = finalizeParsed(title, extractMessagesFromMapping(serverData.mapping, serverData.current_node));
      if (parsed) return parsed;
    }
  } catch {
    // Ignore invalid JSON
  }
  return null;
}

/** Parse a ChatGPT share HTML page across Octane, React Router stream, and Next.js formats, including attachments. */
export function parseChatGptShareDetailed(html: string): ParsedChat | null {
  const $ = cheerio.load(html);
  const fromMobile = parseOctaneMobileData($);
  if (fromMobile?.messages.length) return fromMobile;

  const fromStream = parseReactRouterStream(html);
  if (fromStream?.messages.length) return fromStream;

  const fromNext = parseNextData($);
  if (fromNext?.messages.length) return fromNext;

  const fromTranscript = parseOctaneTranscript($);
  if (fromTranscript?.messages.length) return fromTranscript;

  return null;
}

export function parseChatGptShare(html: string): ChatMessage[] {
  return parseChatGptShareDetailed(html)?.messages ?? [];
}

/** Read a ChatGPT share link over HTTP with full browser-style headers. Returns null to allow browser fallback. */
export async function readChatGptShare(url: string): Promise<ParsedChat | null> {
  const u = new URL(url);
  if (!/^(www\.)?(chatgpt\.com|chat\.openai\.com)$/.test(u.hostname)) return null;
  if (!u.pathname.startsWith('/share/') && !u.pathname.startsWith('/s/')) return null;

  const target = `https://chatgpt.com${u.pathname}`;
  const r = await fetch(target, {
    headers: BROWSER_FETCH_HEADERS,
    redirect: 'manual',
    signal: AbortSignal.timeout(20_000),
  });

  if (r.status >= 300 && r.status < 400) {
    return null;
  }
  if (!r.ok) {
    return null;
  }

  const html = await r.text();
  return parseChatGptShareDetailed(html);
}
