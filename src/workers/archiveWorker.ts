import { buildLosslessArchive } from '../core/codec';

interface WorkerRequest {
  id: string;
  buffer: ArrayBuffer;
  filename: string;
  mimeType: string;
  lastModified?: number;
  compression: 'gzip' | 'none';
  chunkSize: number;
  password?: string;
}

const activeCancels = new Set<string>();

self.onmessage = async (event: MessageEvent<WorkerRequest | { type: 'cancel'; id: string }>) => {
  const msg = event.data;
  if ('type' in msg && msg.type === 'cancel') {
    activeCancels.add(msg.id);
    return;
  }

  const req = msg as WorkerRequest;
  try {
    const bytes = new Uint8Array(req.buffer);
    const result = await buildLosslessArchive(bytes, {
      filename: req.filename,
      mimeType: req.mimeType,
      lastModified: req.lastModified,
      compression: req.compression,
      chunkSize: req.chunkSize,
      password: req.password,
      onProgress: (percent, stage) => {
        self.postMessage({ type: 'progress', id: req.id, percent, stage });
      },
      shouldCancel: () => activeCancels.has(req.id),
    });
    activeCancels.delete(req.id);
    self.postMessage({ type: 'done', id: req.id, result });
  } catch (err) {
    activeCancels.delete(req.id);
    self.postMessage({
      type: 'error',
      id: req.id,
      error: err instanceof Error ? err.message : 'Worker processing failed',
    });
  }
};
