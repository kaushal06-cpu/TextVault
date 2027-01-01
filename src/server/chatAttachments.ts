import { isIP } from 'node:net';
import type * as cheerio from 'cheerio';
import type { Element } from 'domhandler';

export type AttachmentKind =
  | 'image'
  | 'gif'
  | 'video'
  | 'audio'
  | 'pdf'
  | 'archive'
  | 'document'
  | 'file'
  | 'hidden';

export interface ChatAttachment {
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
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|avif|bmp|tiff?|heic|heif|svg)(?:$|[?#])/i;
const GIF_EXT_RE = /\.gif(?:$|[?#])/i;
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|mkv|avi|ogv)(?:$|[?#])/i;
const AUDIO_EXT_RE = /\.(mp3|wav|ogg|m4a|flac|aac|opus)(?:$|[?#])/i;
const PDF_EXT_RE = /\.pdf(?:$|[?#])/i;
const ARCHIVE_EXT_RE = /\.(zip|rar|7z|tar|gz|tgz|bz2|xz)(?:$|[?#])/i;
const DOC_EXT_RE = /\.(docx?|xlsx?|pptx?|csv|tsv|txt|md|rtf|odt|ods|odp|json|xml|yaml|yml|epub)(?:$|[?#])/i;

const ANY_FILE_EXT_RE =
  /\.(png|jpe?g|webp|gif|avif|bmp|svg|mp4|webm|mov|m4v|mkv|mp3|wav|ogg|m4a|flac|pdf|zip|rar|7z|tar|gz|tgz|docx?|xlsx?|pptx?|csv|tsv|txt|md|rtf|odt|ods|odp|json|xml|epub)(?:$|[?#])/i;

const MAX_DATA_IMAGE_LEN = 5 * 1024 * 1024;
const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

const UI_IMAGE_NOISE_RE =
  /(favicon|avatar|profile[_-]?pic|apple-touch-icon|sprite|emoji|twemoji|logo|icon-\d+|_next\/static\/media\/.*\.svg|googleusercontent\.com\/a\/|pbs\.twimg\.com\/profile_images)/i;

/** Allowlisted CDN / media hosts for safe server-side attachment downloads. */
export const ATTACHMENT_ALLOWED_HOSTS = [
  'chatgpt.com',
  'chat.openai.com',
  'openai.com',
  'oaiusercontent.com',
  'oaistatic.com',
  'claude.ai',
  'anthropic.com',
  'claudeusercontent.com',
  'gemini.google.com',
  'googleusercontent.com',
  'gstatic.com',
  'ggpht.com',
  'grok.com',
  'x.ai',
  'x.com',
  'twimg.com',
  'deepseek.com',
  'deepseekcdn.com',
  'meta.ai',
  'fbcdn.net',
  'fbsbx.com',
  'perplexity.ai',
  'pplx.ai',
  'r2.cloudflarestorage.com',
  'sarvam.ai',
  'mistral.ai',
  'copilot.microsoft.com',
  'bing.com',
  'poe.com',
  'poecdn.net',
  'pfst.cf2.poecdn.net',
  'qwen.ai',
  'qwenlm.ai',
  'alicdn.com',
  'kimi.com',
  'moonshot.cn',
  'z.ai',
  'chatglm.cn',
  'huggingface.co',
  'character.ai',
  'you.com',
  'phind.com',
  'amazonaws.com',
  'blob.core.windows.net',
  'storage.googleapis.com',
];

export function isAllowedAttachmentHost(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:' || u.port || u.username || u.password) return false;
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
    if (isIP(host) !== 0) return false;
    return ATTACHMENT_ALLOWED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

export function sanitizeAttachmentUrl(raw: unknown, baseUrl?: string): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  if (trimmed.startsWith('data:')) {
    if (trimmed.length <= MAX_DATA_IMAGE_LEN && SAFE_DATA_IMAGE_RE.test(trimmed)) {
      return trimmed;
    }
    return undefined;
  }

  try {
    const u = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    if (u.protocol !== 'https:' || u.port || u.username || u.password) return undefined;
    const host = u.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return undefined;
    if (isIP(host) !== 0) return undefined;
    return u.toString();
  } catch {
    return undefined;
  }
}

export function classifyAttachment(url?: string, name?: string, mimeType?: string): AttachmentKind {
  const mime = (mimeType ?? '').toLowerCase();
  const target = `${name ?? ''} ${url ?? ''}`;

  if (mime === 'image/gif' || GIF_EXT_RE.test(target)) return 'gif';
  if (mime.startsWith('image/') || IMAGE_EXT_RE.test(target) || /^data:image\//i.test(url ?? '')) return 'image';
  if (mime.startsWith('video/') || VIDEO_EXT_RE.test(target)) return 'video';
  if (mime.startsWith('audio/') || AUDIO_EXT_RE.test(target)) return 'audio';
  if (mime === 'application/pdf' || PDF_EXT_RE.test(target)) return 'pdf';
  if (
    /zip|rar|7z|tar|gzip|compressed/i.test(mime) ||
    ARCHIVE_EXT_RE.test(target)
  ) {
    return 'archive';
  }
  if (
    /word|excel|powerpoint|officedocument|spreadsheet|presentation|csv|json|xml|markdown|text\/plain|rtf/i.test(mime) ||
    DOC_EXT_RE.test(target)
  ) {
    return 'document';
  }
  return 'file';
}

export function filenameFromAttachment(url?: string, name?: string, kind: AttachmentKind = 'file'): string {
  const cleanedName = (name ?? '').replace(/[\r\n\t/\\]+/g, ' ').trim();
  if (cleanedName && cleanedName.length <= 160 && !/^https?:\/\//i.test(cleanedName)) {
    return cleanedName;
  }
  if (url && !url.startsWith('data:')) {
    try {
      const u = new URL(url);
      const seg = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() ?? '').trim();
      if (seg && seg.length <= 140 && seg.includes('.')) {
        return seg.replace(/[\r\n\t/\\]+/g, '_');
      }
    } catch {
      // ignore
    }
  }
  const fallbackExt: Record<AttachmentKind, string> = {
    image: 'png',
    gif: 'gif',
    video: 'mp4',
    audio: 'mp3',
    pdf: 'pdf',
    archive: 'zip',
    document: 'doc',
    file: 'bin',
    hidden: 'txt',
  };
  return `${kind}-attachment.${fallbackExt[kind]}`;
}

export function extractMarkdownAttachments(
  text: string,
  baseUrl?: string,
  messageIndex?: number,
): ChatAttachment[] {
  if (!text || (!text.includes('](') && !text.includes('https://'))) return [];
  const out: ChatAttachment[] = [];

  // Markdown images: ![alt](https://...)
  for (const m of text.matchAll(/!\[([^\]]*)\]\((https?:\/\/[^\s)<>"]+)\)/gi)) {
    const url = sanitizeAttachmentUrl(m[2], baseUrl);
    if (!url || UI_IMAGE_NOISE_RE.test(url)) continue;
    const kind = classifyAttachment(url, m[1]);
    out.push({
      name: filenameFromAttachment(url, m[1], kind),
      kind: kind === 'file' ? 'image' : kind,
      url,
      messageIndex,
      sourceLabel: 'markdown image',
    });
  }

  // Markdown links to media / documents / archives: [label](https://...pdf|.zip|.mp4|.gif|...)
  for (const m of text.matchAll(/(?<!!)\[([^\]]*)\]\((https?:\/\/[^\s)<>"]+)\)/gi)) {
    const rawUrl = m[2];
    if (!ANY_FILE_EXT_RE.test(rawUrl)) continue;
    const url = sanitizeAttachmentUrl(rawUrl, baseUrl);
    if (!url) continue;
    const kind = classifyAttachment(url, m[1]);
    out.push({
      name: filenameFromAttachment(url, m[1], kind),
      kind,
      url,
      messageIndex,
      sourceLabel: 'file link',
    });
  }

  return dedupeAttachments(out);
}

/** Extract images, GIFs, videos, audio, downloadable files, and hidden-file notices inside a rendered message DOM node. */
export function extractDomAttachments(
  $: cheerio.CheerioAPI,
  root: Element,
  baseUrl: string,
  messageIndex: number,
): ChatAttachment[] {
  const $root = $(root);
  const out: ChatAttachment[] = [];

  // 1. Explicit hidden-attachment indicators (e.g., Claude "Files hidden when shared")
  const textContent = $root.text();
  if (/files?\s+hidden\s+when\s+shared/i.test(textContent)) {
    out.push({
      name: 'Uploaded file hidden by platform when shared',
      kind: 'hidden',
      hidden: true,
      messageIndex,
      sourceLabel: 'hidden by platform',
    });
  }

  const pickBestSrcset = (srcset?: string): string => {
    if (!srcset) return '';
    const candidates = srcset
      .split(',')
      .map((part) => {
        const tokens = part.trim().split(/\s+/);
        const url = tokens[0] ?? '';
        const descriptor = tokens[1] ?? '';
        const score = descriptor.endsWith('w')
          ? Number.parseFloat(descriptor)
          : descriptor.endsWith('x')
            ? Number.parseFloat(descriptor) * 1000
            : 0;
        return { url, score: Number.isFinite(score) ? score : 0 };
      })
      .filter((c) => c.url);
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0]?.url ?? '';
  };

  // 2. Images & GIFs (including srcset and <picture> sources)
  $root.find('img').each((_, el) => {
    const $img = $(el);
    const src =
      $img.attr('src') ||
      $img.attr('data-src') ||
      pickBestSrcset($img.attr('srcset')) ||
      pickBestSrcset($img.attr('data-srcset')) ||
      '';
    const alt = ($img.attr('alt') ?? '').trim();
    if (!src) return;
    const width = Number($img.attr('width') || 0);
    const height = Number($img.attr('height') || 0);
    if ((width > 0 && width < 48) || (height > 0 && height < 48)) return;
    if (UI_IMAGE_NOISE_RE.test(src) || /^(icon|avatar|logo|emoji|claude|chatgpt|gemini|grok)$/i.test(alt)) return;

    const url = sanitizeAttachmentUrl(src, baseUrl);
    if (!url) return;
    const kind = classifyAttachment(url, alt);
    out.push({
      name: filenameFromAttachment(url, alt, kind === 'file' ? 'image' : kind),
      kind: kind === 'file' ? 'image' : kind,
      url,
      messageIndex,
      sourceLabel: 'image',
    });
  });

  $root.find('picture source[srcset]').each((_, el) => {
    const $src = $(el);
    const best = pickBestSrcset($src.attr('srcset'));
    const url = sanitizeAttachmentUrl(best, baseUrl);
    if (!url || UI_IMAGE_NOISE_RE.test(url)) return;
    const kind = classifyAttachment(url, undefined, $src.attr('type'));
    out.push({
      name: filenameFromAttachment(url, undefined, kind === 'file' ? 'image' : kind),
      kind: kind === 'file' ? 'image' : kind,
      mimeType: $src.attr('type') || undefined,
      url,
      messageIndex,
      sourceLabel: 'image',
    });
  });

  // 3. Videos
  $root.find('video').each((_, el) => {
    const $vid = $(el);
    const src = $vid.attr('src') || $vid.find('source').first().attr('src') || '';
    const url = sanitizeAttachmentUrl(src, baseUrl);
    if (url) {
      const mime = $vid.find('source').first().attr('type') || undefined;
      out.push({
        name: filenameFromAttachment(url, $vid.attr('title'), 'video'),
        kind: 'video',
        mimeType: mime,
        url,
        messageIndex,
        sourceLabel: 'video',
      });
    }
    const posterUrl = sanitizeAttachmentUrl($vid.attr('poster'), baseUrl);
    if (posterUrl) {
      out.push({
        name: filenameFromAttachment(posterUrl, 'video-poster.png', 'image'),
        kind: 'image',
        url: posterUrl,
        messageIndex,
        sourceLabel: 'video poster',
      });
    }
  });

  // 3b. Elements exposing direct data-download-url / data-file-url attributes
  $root.find('[data-download-url], [data-file-url], [data-attachment-url]').each((_, el) => {
    const $el = $(el);
    const raw =
      $el.attr('data-download-url') ||
      $el.attr('data-file-url') ||
      $el.attr('data-attachment-url') ||
      '';
    const url = sanitizeAttachmentUrl(raw, baseUrl);
    if (!url) return;
    const label = ($el.attr('data-file-name') || $el.attr('download') || $el.text() || '').trim();
    const kind = classifyAttachment(url, label);
    out.push({
      name: filenameFromAttachment(url, label, kind),
      kind,
      url,
      messageIndex,
      sourceLabel: 'attachment',
    });
  });

  // 4. Audio
  $root.find('audio').each((_, el) => {
    const $aud = $(el);
    const src = $aud.attr('src') || $aud.find('source').first().attr('src') || '';
    const url = sanitizeAttachmentUrl(src, baseUrl);
    if (!url) return;
    const mime = $aud.find('source').first().attr('type') || undefined;
    out.push({
      name: filenameFromAttachment(url, $aud.attr('title'), 'audio'),
      kind: 'audio',
      mimeType: mime,
      url,
      messageIndex,
      sourceLabel: 'audio',
    });
  });

  // 5. Direct download links & links to documents, PDFs, ZIPs, videos, GIFs, images
  $root.find('a[href]').each((_, el) => {
    const $a = $(el);
    const href = $a.attr('href') || '';
    const isDownload = $a.attr('download') !== undefined;
    const label = ($a.text() || $a.attr('title') || $a.attr('download') || '').trim();
    if (!isDownload && !ANY_FILE_EXT_RE.test(href)) return;
    const url = sanitizeAttachmentUrl(href, baseUrl);
    if (!url) return;
    const kind = classifyAttachment(url, label);
    out.push({
      name: filenameFromAttachment(url, label, kind),
      kind,
      url,
      messageIndex,
      sourceLabel: isDownload ? 'download' : 'file link',
    });
  });

  // 6. Platform attachment chips/cards (even when the platform omits the downloadable URL)
  $root.find('[data-testid*="attachment"], [data-testid*="file-thumbnail"], [data-testid*="file-card"], [class*="file-attachment"]').each((_, el) => {
    const $chip = $(el);
    const label = $chip.text().replace(/\s+/g, ' ').trim();
    if (!label || label.length > 140) return;
    if (/files?\s+hidden/i.test(label)) return;
    if (ANY_FILE_EXT_RE.test(label)) {
      const link = $chip.find('a[href]').first().attr('href') || $chip.find('img').first().attr('src');
      const url = sanitizeAttachmentUrl(link, baseUrl);
      const kind = classifyAttachment(url, label);
      out.push({
        name: filenameFromAttachment(url, label, kind),
        kind,
        url,
        hidden: !url,
        messageIndex,
        sourceLabel: url ? 'attachment' : 'metadata only (not shared)',
      });
    }
  });

  return dedupeAttachments(out);
}

export function dedupeAttachments(list: ChatAttachment[]): ChatAttachment[] {
  const seen = new Set<string>();
  const out: ChatAttachment[] = [];
  for (const att of list) {
    const key = att.url
      ? `url:${att.url}`
      : `meta:${att.hidden ? 'h' : 'v'}:${att.kind}:${att.name.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(att);
  }
  return out;
}
