import type { HistoryEntry } from '../types/vault';

/** Export one or more TextVault packages (or arbitrary text entries) into a single ZIP using lazy JSZip import. */
export async function exportEntriesAsZip(
  items: Array<{ filename: string; content: string }>,
): Promise<Uint8Array> {
  const JSZipMod = await import('jszip');
  const JSZip = JSZipMod.default;
  const zip = new JSZip();
  const usedNames = new Set<string>();
  for (const item of items) {
    let name = item.filename || 'package.tv.json';
    let counter = 1;
    while (usedNames.has(name)) {
      const dot = item.filename.lastIndexOf('.');
      const stem = dot > 0 ? item.filename.slice(0, dot) : item.filename;
      const ext = dot > 0 ? item.filename.slice(dot) : '.txt';
      name = `${stem}-${counter}${ext}`;
      counter += 1;
    }
    usedNames.add(name);
    zip.file(name, item.content);
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** Export restored files (bytes) into a single downloadable ZIP archive. */
export async function exportFilesAsZip(
  files: Array<{ filename: string; bytes: Uint8Array }>,
): Promise<Uint8Array> {
  const JSZipMod = await import('jszip');
  const JSZip = JSZipMod.default;
  const zip = new JSZip();
  const usedNames = new Set<string>();
  for (const file of files) {
    let name = file.filename || 'restored.bin';
    let counter = 1;
    while (usedNames.has(name)) {
      const dot = file.filename.lastIndexOf('.');
      const stem = dot > 0 ? file.filename.slice(0, dot) : file.filename;
      const ext = dot > 0 ? file.filename.slice(dot) : '';
      name = `${stem}-${counter}${ext}`;
      counter += 1;
    }
    usedNames.add(name);
    zip.file(name, file.bytes);
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** Read all text files inside a user-dropped ZIP (e.g., exported TextVault package bundles). */
export async function importTextFilesFromZip(
  bytes: Uint8Array,
): Promise<Array<{ name: string; text: string }>> {
  const JSZipMod = await import('jszip');
  const JSZip = JSZipMod.default;
  const zip = await JSZip.loadAsync(bytes);
  const results: Array<{ name: string; text: string }> = [];
  const entries = Object.values(zip.files).filter((f) => !f.dir);
  for (const entry of entries) {
    if (entry.name.startsWith('__MACOSX/')) continue;
    const text = await entry.async('string');
    if (text.trim()) {
      results.push({ name: entry.name.split('/').pop() || entry.name, text });
    }
  }
  return results;
}

export function historyEntryToZipItem(entry: HistoryEntry, serialize: (pkg: HistoryEntry['packageData'], fmt: HistoryEntry['format']) => string) {
  const ext = entry.format === 'markdown' ? 'md' : entry.format === 'yaml' ? 'yaml' : entry.format === 'txt' ? 'txt' : 'json';
  return {
    filename: `${entry.filename}.tv.${ext}`,
    content: serialize(entry.packageData, entry.format),
  };
}
