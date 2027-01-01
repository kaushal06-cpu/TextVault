import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import { chatAssetHandler, chatLinkHandler } from './src/server/chatLink';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 3000);

app.use(express.json({ limit: '16mb' }));

app.post('/api/chat-link', chatLinkHandler);
app.get('/api/chat-asset', chatAssetHandler);

const ALLOWED_MEDIA_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'audio/wav',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/flac',
  'video/mp4',
  'video/webm',
  'application/pdf',
]);

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    aiAvailable: Boolean(process.env.GEMINI_API_KEY),
  });
});

app.post('/api/ai/analyze', async (req, res) => {
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(503).json({
        error: 'Cloud AI analysis is not configured on this server. Add GEMINI_API_KEY in Settings > Secrets to enable opt-in AI descriptions and OCR.',
      });
      return;
    }

    const { category, mimeType, filename, base64Data, textExcerpt } = req.body ?? {};
    if (typeof category !== 'string' || typeof filename !== 'string') {
      res.status(400).json({ error: 'Invalid request payload: category and filename are required.' });
      return;
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const inputParts: Array<
      | { type: 'text'; text: string }
      | { type: 'image' | 'audio' | 'video' | 'document'; mime_type: string; data: string }
    > = [];

    if (typeof base64Data === 'string' && base64Data.length > 0 && typeof mimeType === 'string' && ALLOWED_MEDIA_MIMES.has(mimeType)) {
      const modality: 'image' | 'audio' | 'video' | 'document' = mimeType.startsWith('image/')
        ? 'image'
        : mimeType.startsWith('audio/')
          ? 'audio'
          : mimeType.startsWith('video/')
            ? 'video'
            : 'document';
      inputParts.push({ type: modality, mime_type: mimeType, data: base64Data });
    }

    const prompt =
      category === 'image'
        ? `Analyze the image "${filename}" for a structured archival index. Return strict JSON with keys: sceneDescription (string), ocrText (string, empty if none), detectedObjects (array of {label: string, count: number}), faceCount (integer count only, never identify anyone).`
        : category === 'audio' || category === 'video'
          ? `Analyze "${filename}" for an archival index. Return strict JSON with keys: summary (string), transcript (array of {timestamp: string, text: string}), keyframes (array of {timestamp: string, description: string}).`
          : `Summarize the document "${filename}" for an archival index.${typeof textExcerpt === 'string' ? `\n\nExtracted excerpt:\n${textExcerpt.slice(0, 12000)}` : ''} Return strict JSON with keys: summary (string), headings (array of strings), ocrText (string, empty if not needed).`;

    inputParts.push({ type: 'text', text: prompt });

    const schema =
      category === 'image'
        ? {
            type: 'object',
            properties: {
              sceneDescription: { type: 'string' },
              ocrText: { type: 'string' },
              detectedObjects: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    label: { type: 'string' },
                    count: { type: 'integer' },
                  },
                  required: ['label', 'count'],
                },
              },
              faceCount: { type: 'integer' },
            },
            required: ['sceneDescription', 'ocrText', 'detectedObjects', 'faceCount'],
          }
        : category === 'audio' || category === 'video'
          ? {
              type: 'object',
              properties: {
                summary: { type: 'string' },
                transcript: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      timestamp: { type: 'string' },
                      text: { type: 'string' },
                    },
                    required: ['timestamp', 'text'],
                  },
                },
                keyframes: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      timestamp: { type: 'string' },
                      description: { type: 'string' },
                    },
                    required: ['timestamp', 'description'],
                  },
                },
              },
              required: ['summary', 'transcript', 'keyframes'],
            }
          : {
              type: 'object',
              properties: {
                summary: { type: 'string' },
                headings: { type: 'array', items: { type: 'string' } },
                ocrText: { type: 'string' },
              },
              required: ['summary', 'headings', 'ocrText'],
            };

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: inputParts,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema,
      },
    });

    const rawJson = interaction.output_text?.trim();
    if (!rawJson) {
      res.status(502).json({ error: 'Empty response from AI model.' });
      return;
    }

    res.json({ result: JSON.parse(rawJson) });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    res.status(500).json({ error: `AI enrichment failed: ${message}` });
  }
});

const VITE_CLIENT_NOOP_SHIM = `
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  }
  style.textContent = content;
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function injectQuery(url, queryToInject) {
  if (!url.startsWith('.') && !url.startsWith('/')) return url;
  const [pathname, hash = ''] = url.split('#');
  const [pathPart, search = ''] = pathname.split('?');
  const nextSearch = search ? search + '&' + queryToInject : queryToInject;
  return pathPart + '?' + nextSearch + (hash ? '#' + hash : '');
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export class ErrorOverlay extends HTMLElement {}
`;

async function start() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    // HMR is disabled in this environment; avoid opening a doomed WebSocket to port 24678 or wss:// proxy.
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(VITE_CLIENT_NOOP_SHIM);
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TextVault server listening on http://localhost:${PORT}`);
  });
}

start();
