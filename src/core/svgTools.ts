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
