import { base64ToBytes, bytesToBase64 } from './bytes';
import { mimeToExtension } from './mime';

export interface HtmlAssetRef {
  id: string;
  /** Original src / href / url(...) value as written in markup. */
  rawUrl: string;
  /** HTML tag or CSS property where the asset was found. */
  source: 'img' | 'video' | 'audio' | 'source' | 'css-url' | 'svg-image' | 'link';
  /** Human label derived from alt, title, aria-label, or filename. */
  label: string;
  /** Suggested filename extracted from path or alt text. */
  filename: string;
  /** Whether this reference is missing relative path, remote URL, or embedded Base64 data URL. */
  status: 'missing-relative' | 'remote-http' | 'embedded-data';
  /** MIME type for embedded data URLs (if known). */
  mimeType?: string;
  /** Decoded bytes for embedded data URLs. */
  bytes?: Uint8Array;
  /** True if decoded Base64 data looks truncated or malformed. */
  corrupt?: boolean;
}

export interface HtmlAssetScanResult {
  all: HtmlAssetRef[];
  missingRelative: HtmlAssetRef[];
  remoteHttp: HtmlAssetRef[];
  embeddedData: HtmlAssetRef[];
}

function getAttr(tagAttrs: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`' + `]+))`, 'i');
  const m = tagAttrs.match(re);
  if (!m) return null;
  return (m[1] ?? m[2] ?? m[3] ?? '').trim();
}

function slugifyLabel(raw: string): string {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || 'asset';
}

function filenameFromPath(rawUrl: string, fallbackLabel: string, mimeType?: string): string {
  if (rawUrl.startsWith('data:')) {
    const ext = mimeType ? mimeToExtension(mimeType) : 'bin';
    return `${slugifyLabel(fallbackLabel)}.${ext}`;
  }
  const clean = rawUrl.split('#')[0].split('?')[0];
  const last = clean.split('/').filter(Boolean).pop();
  if (last && last.length <= 80 && !last.startsWith('data:')) return last;
  const ext = mimeType ? mimeToExtension(mimeType) : 'bin';
  return `${slugifyLabel(fallbackLabel)}.${ext}`;
}

export function decodeEmbeddedDataUrl(rawUrl: string): {
  bytes: Uint8Array;
  mimeType: string;
  extension: string;
} | null {
  const commaIdx = rawUrl.indexOf(',');
  if (commaIdx < 0 || !rawUrl.toLowerCase().startsWith('data:')) return null;
  const header = rawUrl.slice(5, commaIdx).trim();
  const dataPart = rawUrl.slice(commaIdx + 1);
  const parts = header.split(';').map((p) => p.trim()).filter(Boolean);
  const mimeType = parts[0] && parts[0].includes('/') ? parts[0].toLowerCase() : 'application/octet-stream';
  const isBase64 = parts.some((p) => p.toLowerCase() === 'base64');

  try {
    const cleanedData = isBase64 ? dataPart.replace(/\s+/g, '') : dataPart;
    const bytes = isBase64
      ? base64ToBytes(cleanedData)
      : new TextEncoder().encode(decodeURIComponent(cleanedData));
    return {
      bytes,
      mimeType,
      extension: mimeToExtension(mimeType),
    };
  } catch {
    return null;
  }
}

function classifyUrl(rawUrl: string): 'missing-relative' | 'remote-http' | 'embedded-data' | 'skip' {
  const t = rawUrl.trim();
  if (!t || t.startsWith('#') || t.startsWith('mailto:') || t.startsWith('tel:') || t.startsWith('javascript:')) {
    return 'skip';
  }
  if (/^data:/i.test(t)) return 'embedded-data';
  if (/^https?:\/\//i.test(t) || /^\/\//.test(t)) return 'remote-http';
  if (/^blob:/i.test(t)) return 'skip';
  return 'missing-relative';
}

/**
 * Normalize whitespace/newlines inside `data:...;base64,...` URLs in HTML/CSS attributes
 * so browsers always decode wrapped Base64 images (common when copied from AI/email).
 */
export function normalizeInlineDataUrls(html: string): string {
  return html.replace(
    /((?:src|href|poster|xlink:href)\s*=\s*)(["'])(data:[^"']+)\2/gi,
    (_full, prefix: string, quote: string, rawDataUrl: string) => {
      const comma = rawDataUrl.indexOf(',');
      if (comma < 0) return _full;
      const header = rawDataUrl.slice(0, comma + 1);
      if (!/;\s*base64\s*,/i.test(header)) return _full;
      const payload = rawDataUrl.slice(comma + 1).replace(/\s+/g, '');
      return `${prefix}${quote}${header}${payload}${quote}`;
    },
  );
}

/**
 * Scan HTML or SVG markup for referenced external/relative assets and embedded Base64 data URLs.
 * Useful both for restoring broken snippets (e.g. `<img src="/images/varta-logo.png">`) and
 * inspecting/downloading embedded Base64 assets from full HTML pages.
 */
export function scanHtmlAssets(markup: string): HtmlAssetScanResult {
  const all: HtmlAssetRef[] = [];
  const seen = new Set<string>();
  let idx = 0;

  const pushRef = (
    rawUrl: string,
    source: HtmlAssetRef['source'],
    label: string,
  ) => {
    const trimmed = rawUrl.trim();
    const status = classifyUrl(trimmed);
    if (status === 'skip') return;
    // Deduplicate identical URLs (for embedded data URLs use length + prefix/suffix fingerprint)
    const key = status === 'embedded-data'
      ? `data:${trimmed.length}:${trimmed.slice(0, 64)}:${trimmed.slice(-24)}`
      : `${source}:${trimmed}`;
    if (seen.has(key)) return;
    seen.add(key);

    if (status === 'embedded-data') {
      const decoded = decodeEmbeddedDataUrl(trimmed);
      all.push({
        id: `asset-${idx++}`,
        rawUrl: trimmed,
        source,
        label: label || (decoded ? `Embedded ${decoded.extension.toUpperCase()}` : 'Embedded Data URL'),
        filename: filenameFromPath(trimmed, label || 'embedded-asset', decoded?.mimeType),
        status,
        mimeType: decoded?.mimeType,
        bytes: decoded?.bytes,
        corrupt: !decoded || decoded.bytes.length === 0,
      });
      return;
    }

    all.push({
      id: `asset-${idx++}`,
      rawUrl: trimmed,
      source,
      label: label || filenameFromPath(trimmed, 'asset'),
      filename: filenameFromPath(trimmed, label || 'asset'),
      status,
    });
  };

  // 1. HTML media & image tags
  const tagRegex = /<(img|video|audio|source|image|link)\b([^>]*?)\/?>/gi;
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(markup)) !== null && all.length < 60) {
    const tag = match[1].toLowerCase();
    const attrs = match[2];
    const alt = getAttr(attrs, 'alt') || getAttr(attrs, 'title') || getAttr(attrs, 'aria-label') || '';

    if (tag === 'link') {
      const rel = (getAttr(attrs, 'rel') || '').toLowerCase();
      if (!rel.includes('icon') && !rel.includes('stylesheet') && !rel.includes('preload')) continue;
      const href = getAttr(attrs, 'href');
      if (href) pushRef(href, 'link', alt || filenameFromPath(href, 'linked-resource'));
      continue;
    }

    if (tag === 'image') {
      const href = getAttr(attrs, 'href') || getAttr(attrs, 'xlink:href');
      if (href) pushRef(href, 'svg-image', alt || 'SVG embedded image');
      continue;
    }

    const src = getAttr(attrs, 'src');
    if (src) {
      pushRef(src, tag as 'img' | 'video' | 'audio' | 'source', alt);
    }
    const poster = getAttr(attrs, 'poster');
    if (poster) {
      pushRef(poster, 'img', alt ? `${alt} (poster)` : 'Video poster');
    }
  }

  // 2. CSS url(...) references inside <style> blocks or inline style attributes
  const styleBlockRegex = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']+))\s*\)/gi;
  while ((match = styleBlockRegex.exec(markup)) !== null && all.length < 60) {
    const urlVal = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (urlVal) pushRef(urlVal, 'css-url', '');
  }

  return {
    all,
    missingRelative: all.filter((a) => a.status === 'missing-relative'),
    remoteHttp: all.filter((a) => a.status === 'remote-http'),
    embeddedData: all.filter((a) => a.status === 'embedded-data'),
  };
}

/**
 * Replace every occurrence of a referenced asset URL inside HTML/CSS with an inline Base64 data URL.
 * Also handles attribute values cleanly so the resulting HTML is fully self-contained and offline-ready.
 */
export function embedAssetIntoHtml(
  html: string,
  targetRawUrl: string,
  bytes: Uint8Array,
  mimeType: string,
): string {
  const dataUrl = `data:${mimeType || 'application/octet-stream'};base64,${bytesToBase64(bytes)}`;
  return html.split(targetRawUrl).join(dataUrl);
}
