import { bytesToBase64 } from './bytes';

/** Minify an SVG string cleanly by removing comments, XML prolog clutter, and excess whitespace between tags. */
export function minifySvg(svg: string): string {
  return svg
    .replace(/^\uFEFF/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/>\s+</g, '><')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Pretty-print an SVG/XML string with consistent 2-space indentation. */
export function prettyPrintSvg(svg: string): string {
  const compact = minifySvg(svg);
  const tokens = compact.replace(/></g, '>\n<').split('\n');
  let indent = 0;
  const out: string[] = [];

  for (const raw of tokens) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('</')) {
      indent = Math.max(0, indent - 1);
    }
    out.push(`${'  '.repeat(indent)}${line}`);
    const isSelfClosing = line.endsWith('/>') || line.startsWith('<?') || line.startsWith('<!');
    const isOpening = line.startsWith('<') && !line.startsWith('</') && !isSelfClosing && !line.includes('</');
    if (isOpening) {
      indent += 1;
    }
  }
  return out.join('\n');
}

/** Wrap any raster image bytes inside a standalone SVG container using an embedded data URL. */
export function wrapImageInSvg(
  bytes: Uint8Array,
  mimeType: string,
  width = 800,
  height = 600,
  title = 'Embedded Image',
): string {
  const safeMime = mimeType.startsWith('image/') ? mimeType : 'image/png';
  const safeTitle = title.replace(/[<>&"']/g, '');
  const dataUrl = `data:${safeMime};base64,${bytesToBase64(bytes)}`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${safeTitle}">`,
    `  <title>${safeTitle}</title>`,
    `  <image href="${dataUrl}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid meet" />`,
    `</svg>`,
  ].join('\n');
}

export interface ExtractedSvgBlock {
  svg: string;
  label?: string;
  dimensions?: { width: number; height: number };
}

function parseNumericSvgAttr(attrs: string, name: string): number | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const match = attrs.match(re);
  if (!match) return null;
  const raw = (match[1] ?? match[2] ?? '').trim();
  if (!raw || raw.endsWith('%')) return null;
  const num = parseFloat(raw);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function parseSvgViewBox(attrs: string): { width: number; height: number } | null {
  const match = attrs.match(/\bviewBox\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  if (!match) return null;
  const raw = (match[1] ?? match[2] ?? '').trim();
  const parts = raw.split(/[\s,]+/).map(Number);
  if (parts.length !== 4 || !parts.every((n) => Number.isFinite(n))) return null;
  const w = parts[2];
  const h = parts[3];
  if (w <= 0 || h <= 0) return null;
  return { width: w, height: h };
}

function extractRootSvgOpenTag(svg: string): { start: number; end: number; attrs: string; selfClosing: boolean } | null {
  const match = svg.match(/<svg\b([^>]*)>/i);
  if (!match || match.index === undefined) return null;
  const full = match[0];
  const selfClosing = full.trimEnd().endsWith('/>');
  const rawAttrs = selfClosing ? match[1].replace(/\/\s*$/, '') : match[1];
  return { start: match.index, end: match.index + full.length, attrs: rawAttrs, selfClosing };
}

function extractSvgDimensions(svg: string): { width: number; height: number } | undefined {
  const tag = extractRootSvgOpenTag(svg);
  if (!tag) return undefined;
  const attrW = parseNumericSvgAttr(tag.attrs, 'width');
  const attrH = parseNumericSvgAttr(tag.attrs, 'height');
  if (attrW && attrH) return { width: Math.round(attrW), height: Math.round(attrH) };
  const vb = parseSvgViewBox(tag.attrs);
  if (vb) return { width: Math.round(vb.width), height: Math.round(vb.height) };
  return undefined;
}

function extractSvgLabel(svg: string): string | undefined {
  const titleMatch = svg.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (titleMatch) {
    const cleaned = titleMatch[1].replace(/\s+/g, ' ').trim();
    if (cleaned) return cleaned.slice(0, 32);
  }
  const textMatch = svg.match(/<text\b[^>]*>([\s\S]*?)<\/text>/i);
  if (textMatch) {
    const stripped = textMatch[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (stripped) return stripped.slice(0, 28);
  }
  return undefined;
}

/** Extract all top-level <svg>...</svg> elements using nesting-aware tag scanning. */
export function extractTopLevelSvgs(text: string, maxCount = 12): ExtractedSvgBlock[] {
  const blocks: ExtractedSvgBlock[] = [];
  const lower = text.toLowerCase();
  let pos = 0;

  while (pos < text.length && blocks.length < maxCount) {
    const start = lower.indexOf('<svg', pos);
    if (start < 0) break;
    const nextChar = lower[start + 4];
    if (nextChar && !/[\s>/]/.test(nextChar)) {
      pos = start + 4;
      continue;
    }

    let depth = 0;
    let cursor = start;
    let foundEnd = -1;

    while (cursor < text.length) {
      const nextOpen = lower.indexOf('<svg', cursor);
      const nextClose = lower.indexOf('</svg', cursor);

      if (nextClose < 0) break;

      if (nextOpen >= 0 && nextOpen < nextClose) {
        const openAfter = lower[nextOpen + 4];
        if (!openAfter || /[\s>/]/.test(openAfter)) {
          const gt = lower.indexOf('>', nextOpen + 4);
          if (gt < 0) break;
          const isSelfClosing = lower.slice(nextOpen, gt + 1).trimEnd().endsWith('/>');
          if (!isSelfClosing) depth += 1;
          cursor = gt + 1;
          continue;
        }
        cursor = nextOpen + 4;
        continue;
      }

      const closeGt = lower.indexOf('>', nextClose + 5);
      if (closeGt < 0) break;
      depth -= 1;
      cursor = closeGt + 1;
      if (depth <= 0) {
        foundEnd = cursor;
        break;
      }
    }

    if (foundEnd < 0) {
      pos = start + 4;
      continue;
    }

    const svg = text.slice(start, foundEnd).trim();
    blocks.push({
      svg,
      label: extractSvgLabel(svg),
      dimensions: extractSvgDimensions(svg),
    });
    pos = foundEnd;
  }

  return blocks;
}

/**
 * Prepare an SVG string for reliable preview rendering and PNG rasterization.
 * Ensures xmlns, explicit numeric width/height (from viewBox when absent), and
 * strips leading XML/DOCTYPE declarations so HTML5 srcDoc never collapses viewBox-only SVGs to 0×0.
 */
export function prepareSvgForRender(rawSvg: string): {
  markup: string;
  width: number;
  height: number;
  hasViewBox: boolean;
} {
  let cleaned = rawSvg
    .replace(/^\uFEFF/, '')
    .replace(/^\s*<\?xml[\s\S]*?\?>\s*/i, '')
    .replace(/^\s*<!DOCTYPE[\s\S]*?>\s*/i, '')
    .trim();

  const tag = extractRootSvgOpenTag(cleaned);
  if (!tag) {
    return { markup: cleaned, width: 512, height: 512, hasViewBox: false };
  }

  let attrs = tag.attrs;
  const vb = parseSvgViewBox(attrs);
  const attrW = parseNumericSvgAttr(attrs, 'width');
  const attrH = parseNumericSvgAttr(attrs, 'height');

  let width = attrW ?? vb?.width ?? 512;
  let height = attrH ?? vb?.height ?? 512;

  const extraAttrs: string[] = [];
  if (!/\bxmlns\s*=/i.test(attrs)) {
    extraAttrs.push('xmlns="http://www.w3.org/2000/svg"');
  }
  if (!vb && attrW && attrH) {
    extraAttrs.push(`viewBox="0 0 ${attrW} ${attrH}"`);
  }
  if (!attrW && vb) {
    if (/\bwidth\s*=/i.test(attrs)) {
      attrs = attrs.replace(/\bwidth\s*=\s*(?:"[^"]*"|'[^']*')/i, `width="${Math.round(vb.width)}"`);
    } else {
      extraAttrs.push(`width="${Math.round(vb.width)}"`);
    }
  }
  if (!attrH && vb) {
    if (/\bheight\s*=/i.test(attrs)) {
      attrs = attrs.replace(/\bheight\s*=\s*(?:"[^"]*"|'[^']*')/i, `height="${Math.round(vb.height)}"`);
    } else {
      extraAttrs.push(`height="${Math.round(vb.height)}"`);
    }
  }
  if (extraAttrs.length > 0 || attrs !== tag.attrs) {
    const joined = extraAttrs.length > 0 ? `${attrs.trimEnd()} ${extraAttrs.join(' ')}` : attrs;
    const replacement = `<svg${joined}${tag.selfClosing ? ' />' : '>'}`;
    cleaned = `${cleaned.slice(0, tag.start)}${replacement}${cleaned.slice(tag.end)}`;
  }

  return {
    markup: cleaned,
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
    hasViewBox: Boolean(vb || (attrW && attrH)),
  };
}

/** Rasterize an SVG string to a PNG Blob in the browser via an offscreen canvas. */
export async function rasterizeSvgToPngBlob(
  rawSvg: string,
  options?: { maxDim?: number; background?: string },
): Promise<{ blob: Blob; width: number; height: number }> {
  const prepared = prepareSvgForRender(rawSvg);
  const maxDim = options?.maxDim ?? 2048;
  const scale = Math.min(1, maxDim / Math.max(prepared.width, prepared.height));
  const outW = Math.max(1, Math.round(prepared.width * scale));
  const outH = Math.max(1, Math.round(prepared.height * scale));

  // Build strict standalone SVG document for Image decoding (never executes scripts).
  const standaloneSvg = prepared.markup.startsWith('<?xml')
    ? prepared.markup
    : `<?xml version="1.0" encoding="UTF-8"?>\n${prepared.markup}`;

  const svgBlob = new Blob([standaloneSvg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error('Could not rasterize this SVG. Check for invalid XML syntax (such as an unescaped "&" character).'));
      el.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context is unavailable.');

    if (options?.background && options.background !== 'transparent') {
      ctx.fillStyle = options.background;
      ctx.fillRect(0, 0, outW, outH);
    }

    ctx.drawImage(img, 0, 0, outW, outH);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => {
        if (b) resolve(b);
        else reject(new Error('PNG export failed on this device.'));
      }, 'image/png');
    });

    return { blob, width: outW, height: outH };
  } finally {
    URL.revokeObjectURL(url);
  }
}
