import { toArrayBuffer } from './bytes';

/** Central clipboard copy utility with modern Clipboard API and execCommand fallback. */
export async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback (e.g. non-secure context or iframe restriction)
    }
  }
  if (typeof document === 'undefined') return false;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  ta.style.top = '0';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  } finally {
    document.body.removeChild(ta);
  }
  return ok;
}

/** Central safe Blob download helper with delayed Object URL revocation. */
export function downloadFile(data: Uint8Array | BlobPart, filename: string, mimeType = 'application/octet-stream'): void {
  const part: BlobPart = data instanceof Uint8Array ? toArrayBuffer(data) : data;
  const blob = new Blob([part], { type: mimeType || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);
}

const activeUrls = new Set<string>();

/** Create and track an Object URL from bytes or a string payload. */
export function createTrackedObjectUrl(data: Uint8Array | string, mimeType: string): string {
  const part: BlobPart = data instanceof Uint8Array ? toArrayBuffer(data) : data;
  const blob = new Blob([part], { type: mimeType || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  activeUrls.add(url);
  return url;
}

/** Safely revoke a tracked Object URL after an optional grace delay. */
export function revokeTrackedObjectUrl(url: string, delayMs = 300): void {
  if (!url) return;
  const run = () => {
    if (activeUrls.has(url)) {
      URL.revokeObjectURL(url);
      activeUrls.delete(url);
    }
  };
  if (delayMs > 0) {
    window.setTimeout(run, delayMs);
  } else {
    run();
  }
}

/** Read text safely from clipboard if permitted. */
export async function readClipboardText(): Promise<string | null> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
    try {
      return await navigator.clipboard.readText();
    } catch {
      return null;
    }
  }
  return null;
}

/** Open a safe HTML/SVG preview blob in a new browser tab without using window.open directly where avoidable. */
export function openBlobInNewTab(content: string | Uint8Array, mimeType: string): string {
  const url = createTrackedObjectUrl(content, mimeType);
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  revokeTrackedObjectUrl(url, 60_000);
  return url;
}

/** Extract files (including pasted images) from a ClipboardEvent. */
export function extractFilesFromClipboardEvent(e: ClipboardEvent): File[] {
  const items = e.clipboardData?.items;
  if (!items) return [];
  const files: File[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item.kind === 'file') {
      const f = item.getAsFile();
      if (f) files.push(f);
    }
  }
  return files;
}
