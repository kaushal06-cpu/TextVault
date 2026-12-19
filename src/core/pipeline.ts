import {
  assemblePackage,
  buildLosslessArchive,
  bytesToBase64,
  DEFAULT_CHUNK_SIZE,
  detectCategory,
} from './codec';
import { extractLayerB } from './extractors';
import type { VaultHeader, VaultLayerA, VaultPackage } from '../types/vault';

export interface ConvertFileOptions {
  compression?: 'gzip' | 'none';
  chunkSize?: number;
  password?: string;
  enableAi?: boolean;
  onProgress?: (percent: number, stage: string) => void;
  signal?: AbortSignal;
}

function runInWorker(
  bytes: Uint8Array,
  filename: string,
  mimeType: string,
  lastModified: number,
  options: ConvertFileOptions,
): Promise<{ header: VaultHeader; layerA: VaultLayerA }> {
  return new Promise((resolve, reject) => {
    if (typeof Worker === 'undefined') {
      buildLosslessArchive(bytes, {
        filename,
        mimeType,
        lastModified,
        compression: options.compression ?? 'gzip',
        chunkSize: options.chunkSize ?? DEFAULT_CHUNK_SIZE,
        password: options.password,
        onProgress: options.onProgress,
        shouldCancel: () => Boolean(options.signal?.aborted),
      })
        .then(resolve)
        .catch(reject);
      return;
    }

    const id = `job-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let worker: Worker;
    try {
      worker = new Worker(new URL('../workers/archiveWorker.ts', import.meta.url), { type: 'module' });
    } catch {
      buildLosslessArchive(bytes, {
        filename,
        mimeType,
        lastModified,
        compression: options.compression ?? 'gzip',
        chunkSize: options.chunkSize ?? DEFAULT_CHUNK_SIZE,
        password: options.password,
        onProgress: options.onProgress,
        shouldCancel: () => Boolean(options.signal?.aborted),
      })
        .then(resolve)
        .catch(reject);
      return;
    }

    const onAbort = () => {
      worker.postMessage({ type: 'cancel', id });
      worker.terminate();
      reject(new Error('CANCELLED'));
    };

    if (options.signal?.aborted) {
      worker.terminate();
      reject(new Error('CANCELLED'));
      return;
    }
    options.signal?.addEventListener('abort', onAbort, { once: true });

    worker.onmessage = (e: MessageEvent) => {
      const msg = e.data;
      if (msg.id !== id) return;
      if (msg.type === 'progress') {
        options.onProgress?.(msg.percent, msg.stage);
      } else if (msg.type === 'done') {
        options.signal?.removeEventListener('abort', onAbort);
        worker.terminate();
        resolve(msg.result);
      } else if (msg.type === 'error') {
        options.signal?.removeEventListener('abort', onAbort);
        worker.terminate();
        reject(new Error(msg.error));
      }
    };

    worker.onerror = () => {
      options.signal?.removeEventListener('abort', onAbort);
      worker.terminate();
      reject(new Error('Background worker encountered an unexpected error.'));
    };

    const bufferCopy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    worker.postMessage(
      {
        id,
        buffer: bufferCopy,
        filename,
        mimeType,
        lastModified,
        compression: options.compression ?? 'gzip',
        chunkSize: options.chunkSize ?? DEFAULT_CHUNK_SIZE,
        password: options.password,
      },
      [bufferCopy],
    );
  });
}

export async function convertFileToPackage(
  file: File,
  options: ConvertFileOptions = {},
): Promise<{ pkg: VaultPackage; aiWarning?: string; originalBytes: Uint8Array }> {
  const report = options.onProgress ?? (() => {});
  report(3, 'Reading file bytes locally');
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const mimeType = file.type || 'application/octet-stream';
  const category = detectCategory(file.name, mimeType);

  if (options.signal?.aborted) throw new Error('CANCELLED');

  const { header, layerA } = await runInWorker(bytes, file.name, mimeType, file.lastModified, {
    ...options,
    onProgress: (pct, stage) => report(Math.min(82, Math.round(pct * 0.82)), stage),
  });

  if (options.signal?.aborted) throw new Error('CANCELLED');
  report(86, 'Extracting Layer B readable content locally');
  const layerB = await extractLayerB(bytes, file.name, mimeType, category);

  let aiWarning: string | undefined;
  if (options.enableAi) {
    report(93, 'Running optional cloud AI content enrichment');
    try {
      const canSendRaw = bytes.length <= 6 * 1024 * 1024;
      const details = layerB.details as { text?: string };
      const response = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: options.signal,
        body: JSON.stringify({
          category,
          mimeType,
          filename: file.name,
          base64Data: canSendRaw ? bytesToBase64(bytes) : undefined,
          textExcerpt: details.text?.slice(0, 12000),
        }),
      });
      const json = await response.json();
      if (!response.ok) {
        aiWarning = json.error || 'AI enrichment unavailable; local Layer B saved.';
      } else if (json.result) {
        layerB.aiEnhanced = true;
        layerB.details = {
          ...layerB.details,
          ...json.result,
          source: 'local+ai',
        };
        if (typeof json.result.sceneDescription === 'string' && json.result.sceneDescription) {
          layerB.summary = json.result.sceneDescription;
        } else if (typeof json.result.summary === 'string' && json.result.summary) {
          layerB.summary = json.result.summary;
        }
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw new Error('CANCELLED');
      aiWarning = 'Cloud AI could not be reached; saved local Layer B extraction only.';
    }
  }

  report(100, 'Complete');
  return {
    pkg: assemblePackage(header, layerA, layerB),
    aiWarning,
    originalBytes: bytes,
  };
}
