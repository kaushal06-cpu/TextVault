import { bytesToBase64 } from './bytes';
import { getExtensionEntry } from './mime';

/** Read an upload for the Restore box. Binary files become data URLs so no bytes are corrupted. */
export async function readUploadAsText(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const entry = getExtensionEntry(file.name.split('.').pop() ?? '');
  const binary = entry ? !entry.isText : bytes.subarray(0, 8192).includes(0);
  if (!binary) return new TextDecoder().decode(bytes);
  const mime = entry?.mime || file.type || 'application/octet-stream';
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}
