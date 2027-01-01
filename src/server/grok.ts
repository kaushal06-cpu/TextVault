import {
  classifyAttachment,
  dedupeAttachments,
  extractMarkdownAttachments,
  filenameFromAttachment,
  sanitizeAttachmentUrl,
  type ChatAttachment,
} from './chatAttachments';
import type { ChatMessage, ParsedChat } from './chatgpt';

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36';

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_QUERY_ID = 'DkQ4faFVsqF3qhESZwk5rw';

interface GrokClientConfig {
  bearer: string;
  queryId: string;
  expiresAt: number;
}

let cachedConfig: GrokClientConfig | null = null;

export function extractGrokShareId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    let match: RegExpMatchArray | null = null;
    if (host === 'grok.com') {
      match = u.pathname.match(/^\/share\/([A-Za-z0-9_-]{8,160})\/?$/);
    } else if (host === 'x.com' || host === 'twitter.com') {
      match = u.pathname.match(/^\/i\/grok\/share\/([A-Za-z0-9_-]{8,160})\/?$/);
    }
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

function isAllowedAssetUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.port && u.hostname === 'abs.twimg.com';
  } catch {
    return false;
  }
}

async function discoverGrokConfig(shareId: string, forceRefresh = false): Promise<GrokClientConfig> {
  if (!forceRefresh && cachedConfig && Date.now() < cachedConfig.expiresAt) {
    return cachedConfig;
  }

  const pageRes = await fetch(`https://x.com/i/grok/share/${encodeURIComponent(shareId)}`, {
    headers: { 'User-Agent': UA, Accept: 'text/html' },
    signal: AbortSignal.timeout(12_000),
  });
  if (!pageRes.ok) {
    throw new Error(`Could not reach Grok share metadata (${pageRes.status}).`);
  }
  const pageHtml = await pageRes.text();
  const jsUrls = [...new Set([...pageHtml.matchAll(/https:\/\/abs\.twimg\.com\/[^"'\s>]+\.js/g)].map((m) => m[0]))]
    .filter(isAllowedAssetUrl);

  let bearer = cachedConfig?.bearer ?? '';
  let queryId = DEFAULT_QUERY_ID;

  const startupBundles = jsUrls.filter((u) => u.includes('startup'));
  for (const url of startupBundles) {
    const code = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10_000) })
      .then((r) => (r.ok ? r.text() : ''))
      .catch(() => '');
    const m = code.match(/AAAAAAAAAAAAAAAAAAAAANRILg[A-Za-z0-9%_-]{60,140}/);
    if (m) {
      bearer = m[0];
      break;
    }
  }

  if (!bearer) {
    throw new Error('Could not initialize anonymous Grok share client.');
  }

  if (forceRefresh) {
    const routeBundle = jsUrls.find((u) => u.includes('startup-dynamic-'));
    if (routeBundle) {
      const code = await fetch(routeBundle, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12_000) })
        .then((r) => (r.ok ? r.text() : ''))
        .catch(() => '');
      const routeIdx = code.indexOf('/i/grok/share/$id');
      if (routeIdx >= 0) {
        const nearby = code.slice(Math.max(0, routeIdx - 400), routeIdx + 400);
        const chunkMatch = nearby.match(/\.\/([a-z0-9]+\.js)/);
        if (chunkMatch) {
          const base = routeBundle.slice(0, routeBundle.lastIndexOf('/') + 1);
          const chunkUrl = `${base}${chunkMatch[1]}`;
          if (isAllowedAssetUrl(chunkUrl)) {
            const chunkCode = await fetch(chunkUrl, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10_000) })
              .then((r) => (r.ok ? r.text() : ''))
              .catch(() => '');
            const depMatch = chunkCode.match(/fetchSharedConversation[^}]*\.\/([a-z0-9]+\.js)/);
            if (depMatch) {
              const depUrl = `${base}${depMatch[1]}`;
              if (isAllowedAssetUrl(depUrl)) {
                const depCode = await fetch(depUrl, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10_000) })
                  .then((r) => (r.ok ? r.text() : ''))
                  .catch(() => '');
                const qMatch = depCode.match(/id:`([A-Za-z0-9_-]{16,32})`[^}]*name:`GrokShare`/);
                if (qMatch) queryId = qMatch[1];
              }
            }
          }
        }
      }
    }
  }

  cachedConfig = {
    bearer,
    queryId,
    expiresAt: Date.now() + CACHE_TTL_MS,
  };
  return cachedConfig;
}

async function activateGuestToken(bearer: string): Promise<string> {
  const res = await fetch('https://api.x.com/1.1/guest/activate.json', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${bearer}`,
      'User-Agent': UA,
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`Guest session activation failed (${res.status}).`);
  }
  const data = (await res.json()) as { guest_token?: string };
  if (!data.guest_token) {
    throw new Error('Missing guest token for Grok share lookup.');
  }
  return data.guest_token;
}

function cleanGrokMessage(raw: string): string {
  return raw
    .replace(/<grok:(?:render|richcontent)\b[^>]*?(?:\/>|>[\s\S]*?<\/grok:(?:render|richcontent)>)/gi, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function resolveGrokAssetUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('//')) return sanitizeAttachmentUrl(`https:${trimmed}`);
  if (/^users\//i.test(trimmed) || trimmed.startsWith('/')) {
    return sanitizeAttachmentUrl(`https://assets.grok.com/${trimmed.replace(/^\/+/, '')}`);
  }
  return sanitizeAttachmentUrl(trimmed);
}

function extractGrokItemAttachments(item: any, messageIndex: number): ChatAttachment[] {
  const out: ChatAttachment[] = [];

  // 1. file_attachments from GrokShare GraphQL
  if (Array.isArray(item?.file_attachments)) {
    for (const f of item.file_attachments) {
      if (!f || typeof f !== 'object') continue;
      const url = resolveGrokAssetUrl(f.url);
      const mimeType = typeof f.mime_type === 'string' ? f.mime_type : typeof f.mimeType === 'string' ? f.mimeType : undefined;
      const name = typeof f.file_name === 'string' ? f.file_name : typeof f.fileName === 'string' ? f.fileName : undefined;
      if (!url && !name) continue;
      const kind = classifyAttachment(url, name, mimeType);
      out.push({
        name: filenameFromAttachment(url, name, kind),
        kind,
        mimeType,
        url,
        hidden: !url,
        messageIndex,
        sourceLabel: url ? 'file attachment' : 'hidden by platform',
      });
    }
  }

  // 2. card_attachments (JSON strings or objects containing images, generated images, or files)
  if (Array.isArray(item?.card_attachments)) {
    for (const rawCard of item.card_attachments) {
      let card: any = rawCard;
      if (typeof rawCard === 'string') {
        try {
          card = JSON.parse(rawCard);
        } catch {
          continue;
        }
      }
      if (!card || typeof card !== 'object') continue;
      const cardType = String(card.card_type ?? card.cardType ?? card.type ?? '').toLowerCase();
      if (cardType === 'citation_card' || cardType === 'render_citation' || cardType === 'render_inline_citation') continue;

      const chunk = card.image_chunk ?? card.imageChunk ?? card.image;
      const url = resolveGrokAssetUrl(
        card.image_url ?? card.imageUrl ?? chunk?.imageUrl ?? chunk?.image_url ?? chunk?.original ?? chunk?.thumbnail ?? card.url ?? card.original ?? card.thumbnail,
      );
      const name =
        (typeof card.file_name === 'string' && card.file_name) ||
        (typeof card.fileName === 'string' && card.fileName) ||
        (typeof card.title === 'string' && card.title) ||
        (typeof chunk?.title === 'string' && chunk.title) ||
        undefined;
      const mimeType =
        (typeof card.mime_type === 'string' && card.mime_type) ||
        (typeof card.mimeType === 'string' && card.mimeType) ||
        (typeof card.content_type === 'string' && card.content_type) ||
        undefined;
      const sizeVal = Number(card.file_size ?? card.fileSize);
      const sizeBytes = Number.isFinite(sizeVal) && sizeVal > 0 ? sizeVal : undefined;
      if (!url) continue;
      const kind = classifyAttachment(url, name, mimeType);
      out.push({
        id: typeof card.id === 'string' ? card.id : undefined,
        name: filenameFromAttachment(url, name, kind),
        kind,
        mimeType,
        sizeBytes,
        url,
        messageIndex,
        sourceLabel: cardType.includes('generated') ? 'generated image' : 'attachment',
      });
    }
  }

  // 3. Additional attachment/media fields if exposed by Grok
  const extraLists = [
    item?.image_attachments,
    item?.video_attachments,
    item?.media_attachments,
    item?.attachments,
    item?.assets,
    item?.media_urls,
    item?.generated_image_urls,
  ];
  for (const list of extraLists) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (typeof entry === 'string') {
        const url = resolveGrokAssetUrl(entry);
        if (!url) continue;
        const kind = classifyAttachment(url);
        out.push({
          name: filenameFromAttachment(url, undefined, kind),
          kind,
          url,
          messageIndex,
          sourceLabel: 'attachment',
        });
      } else if (entry && typeof entry === 'object') {
        const url = resolveGrokAssetUrl(
          entry.url ?? entry.download_url ?? entry.media_url ?? entry.image_url ?? entry.src ?? entry.preview_url,
        );
        const name =
          (typeof entry.file_name === 'string' && entry.file_name) ||
          (typeof entry.fileName === 'string' && entry.fileName) ||
          (typeof entry.name === 'string' && entry.name) ||
          undefined;
        const mimeType =
          (typeof entry.mime_type === 'string' && entry.mime_type) ||
          (typeof entry.mimeType === 'string' && entry.mimeType) ||
          undefined;
        if (!url && !name) continue;
        const kind = classifyAttachment(url, name, mimeType);
        out.push({
          name: filenameFromAttachment(url, name, kind),
          kind,
          mimeType,
          url,
          hidden: !url,
          messageIndex,
          sourceLabel: url ? 'attachment' : 'hidden by platform',
        });
      }
    }
  }

  // 4. Direct downloadable file URLs inside web_results (ignoring regular webpage citations)
  if (Array.isArray(item?.web_results)) {
    for (const wr of item.web_results) {
      if (!wr || typeof wr !== 'object' || typeof wr.url !== 'string') continue;
      if (!/\.(png|jpe?g|webp|gif|mp4|webm|mov|mp3|wav|pdf|zip|rar|7z|tar|gz|docx?|xlsx?|pptx?|csv|txt)(?:$|[?#])/i.test(wr.url)) {
        continue;
      }
      const url = resolveGrokAssetUrl(wr.url);
      if (!url) continue;
      const kind = classifyAttachment(url, typeof wr.title === 'string' ? wr.title : undefined);
      out.push({
        name: filenameFromAttachment(url, typeof wr.title === 'string' ? wr.title : undefined, kind),
        kind,
        url,
        messageIndex,
        sourceLabel: 'file link',
      });
    }
  }

  return dedupeAttachments(out);
}

const EXPLICIT_ATTACH_RE =
  /refer to the attached content|attached (?:file|pdf|image|screenshot|photo|document|doc|video|audio|gif|zip|archive|spreadsheet|csv)/i;

const SHORT_VISUAL_PROMPT_RE =
  /^\s*(?:what(?:'|’)?s|what is|explain|read|transcribe|summarize|sum up|analyze|analyse|check|review|describe|translate|solve|fix|decode|ocr|interpret)\s+this(?:\s+(?:image|pic|picture|photo|screenshot|chart|table|pdf|file|doc|document|video|gif|diagram|code))?\s*[?.!]*\s*$/i;

const ASSISTANT_DESCRIBES_ATTACHMENT_RE =
  /^\s*(?:\*{0,2}\s*[\u2705\u2611\u2713]?\s*)?(?:this is (?:your|a|an|the)|from the (?:attached|uploaded|provided|pdf|image|screenshot|photo|chart|table|document|file)|in (?:the|your) (?:attached|uploaded|image|screenshot|photo|pdf|document|file))/i;

function parseGrokSharePayload(payload: any): ParsedChat | null {
  const share = payload?.data?.get_grok_share;
  if (!share || !Array.isArray(share.items)) return null;

  const messages: ChatMessage[] = [];
  let userMessageCount = 0;
  let hiddenNotice = false;

  for (let i = 0; i < share.items.length; i += 1) {
    const item = share.items[i];
    const sender = String(item?.sender ?? '').toLowerCase();
    const role = sender === 'user' || sender === 'human' ? 'user' : 'assistant';
    if (role === 'user') userMessageCount += 1;
    const text = typeof item?.message === 'string' ? cleanGrokMessage(item.message) : '';
    const itemAtts = extractGrokItemAttachments(item, messages.length);
    const mdAtts = extractMarkdownAttachments(text, 'https://grok.com', messages.length);
    const attachments = dedupeAttachments([...itemAtts, ...mdAtts]);

    if (role === 'user' && attachments.length === 0) {
      const nextItem = share.items[i + 1];
      const nextText = typeof nextItem?.message === 'string' ? cleanGrokMessage(nextItem.message) : '';
      const explicitHit = EXPLICIT_ATTACH_RE.test(text);
      const implicitHit =
        SHORT_VISUAL_PROMPT_RE.test(text) && ASSISTANT_DESCRIBES_ATTACHMENT_RE.test(nextText);

      if (explicitHit || implicitHit) {
        hiddenNotice = true;
        attachments.push({
          name: `Attachment omitted by Grok (your message ${userMessageCount})`,
          kind: 'hidden',
          hidden: true,
          messageIndex: messages.length,
          sourceLabel: 'hidden by platform',
        });
      }
    }

    if (text || attachments.length) {
      messages.push({
        role,
        text: text || `[${attachments.map((a) => a.name).join(', ')}]`,
        attachments: attachments.length ? attachments : undefined,
      });
    }
  }

  if (!messages.length) return null;
  const allAtts = dedupeAttachments(messages.flatMap((m) => m.attachments ?? []));
  const title = typeof share.title === 'string' && share.title.trim() ? share.title.trim() : undefined;
  return {
    platform: 'Grok',
    title,
    messages,
    attachments: allAtts.length ? allAtts : undefined,
    hiddenAttachmentNotice: hiddenNotice || allAtts.some((a) => a.hidden) || undefined,
  };
}

/** Read a public Grok share link (grok.com/share/... or x.com/i/grok/share/...) via X's public GraphQL share endpoint. */
export async function readGrokShare(rawUrl: string): Promise<ParsedChat | null> {
  const shareId = extractGrokShareId(rawUrl);
  if (!shareId) return null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const config = await discoverGrokConfig(shareId, attempt > 0);
    const guestToken = await activateGuestToken(config.bearer);
    const vars = encodeURIComponent(JSON.stringify({ grokShareId: shareId }));
    const endpoint = `https://api.x.com/graphql/${encodeURIComponent(config.queryId)}/GrokShare?variables=${vars}`;

    const res = await fetch(endpoint, {
      headers: {
        Authorization: `Bearer ${config.bearer}`,
        'x-guest-token': guestToken,
        'User-Agent': UA,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(15_000),
    });

    if ((res.status === 400 || res.status === 404) && attempt === 0) {
      cachedConfig = null;
      continue;
    }
    if (!res.ok) return null;

    const json = await res.json();
    const parsed = parseGrokSharePayload(json);
    if (parsed?.messages.length) return parsed;
    return null;
  }

  return null;
}
