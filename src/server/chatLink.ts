import { spawn } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { isIP } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Request, Response } from 'express';
import { BROWSER_FETCH_HEADERS, readChatGptShare, type ParsedChat } from './chatgpt';
import { isAllowedAttachmentHost } from './chatAttachments';
import { detectPlatform, extractMessagesFromHtml, isChallengePage } from './chatParsers';
import { readClaudeShare } from './claude';
import { readGrokShare } from './grok';

const HOSTS = [
  'chatgpt.com',
  'chat.openai.com',
  'claude.ai',
  'gemini.google.com',
  'bard.google.com',
  'g.co',
  'grok.com',
  'x.com',
  'chat.deepseek.com',
  'deepseek.com',
  'indus.sarvam.ai',
  'sarvam.ai',
  'meta.ai',
  'perplexity.ai',
  'pplx.ai',
  'chat.mistral.ai',
  'mistral.ai',
  'copilot.microsoft.com',
  'poe.com',
  'chat.qwen.ai',
  'qwenlm.ai',
  'qwen.ai',
  'kimi.com',
  'kimi.moonshot.cn',
  'chat.z.ai',
  'z.ai',
  'chatglm.cn',
  'huggingface.co',
  'character.ai',
  'you.com',
  'phind.com',
  'duck.ai',
  't3.chat',
  'lmarena.ai',
  'chat.lmsys.org',
  'notebooklm.google.com',
];

const PRIVATE_CHAT_PATTERNS = [
  /^https:\/\/(www\.)?claude\.ai\/chat\//i,
  /^https:\/\/(www\.)?chatgpt\.com\/c\//i,
  /^https:\/\/(www\.)?chat\.openai\.com\/c\//i,
  /^https:\/\/gemini\.google\.com\/app(\/|$)/i,
  /^https:\/\/chat\.deepseek\.com\/a\/chat\/(?!s\/)/i,
  /^https:\/\/chat\.mistral\.ai\/chat\//i,
];

const MAX_RESPONSE_BYTES = 20 * 1024 * 1024;
const MAX_REDIRECTS = 5;

const DESKTOP_USER_AGENTS = [
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36',
];

const ALWAYS_RENDER_PLATFORMS = new Set(['Claude']);

export function isAllowedChatUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.port || u.username || u.password) return false;
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
    if (isIP(host) !== 0) return false;
    return HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

function isPrivateOrBlockedIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
    if (a === 192 && b === 168) return true; // RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (family === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // ULA
    if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
      return true; // link-local
    }
    if (lower.startsWith('ff')) return true; // multicast
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateOrBlockedIp(mapped[1]);
    return false;
  }
  return true;
}

async function assertSafePublicHost(rawUrl: string): Promise<void> {
  if (!isAllowedChatUrl(rawUrl)) {
    throw new Error('This link is not from a supported public AI chat domain.');
  }
  const host = new URL(rawUrl).hostname;
  const records = await lookup(host, { all: true });
  if (!records.length) {
    throw new Error('Could not resolve the host address.');
  }
  for (const rec of records) {
    if (isPrivateOrBlockedIp(rec.address)) {
      throw new Error('Blocked unsafe destination address.');
    }
  }
}

async function readTextWithLimit(res: globalThis.Response, maxBytes = MAX_RESPONSE_BYTES): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error('The shared page exceeded the maximum allowed size.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(combined);
}

async function safeFetchHtml(startUrl: string): Promise<{ finalUrl: string; status: number; html: string }> {
  let current = startUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    await assertSafePublicHost(current);
    const res = await fetch(current, {
      headers: BROWSER_FETCH_HEADERS,
      redirect: 'manual',
      signal: AbortSignal.timeout(18_000),
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) return { finalUrl: current, status: res.status, html: '' };
      const next = new URL(loc, current).toString();
      if (!isAllowedChatUrl(next)) {
        throw new Error('The link redirected to an unsupported site.');
      }
      current = next;
      continue;
    }
    const contentType = res.headers.get('content-type') ?? '';
    if (contentType && !/text\/html|application\/xhtml|application\/json|text\/plain/i.test(contentType)) {
      return { finalUrl: current, status: res.status, html: '' };
    }
    const html = await readTextWithLimit(res);
    return { finalUrl: current, status: res.status, html };
  }
  throw new Error('Too many redirects while opening the share link.');
}

function findChromiumBinary(): string | null {
  const candidates: string[] = [];

  if (process.env.CHROME_PATH) candidates.push(process.env.CHROME_PATH);
  if (process.env.CHROMIUM_PATH) candidates.push(process.env.CHROMIUM_PATH);

  const pwBase = process.env.PLAYWRIGHT_BROWSERS_PATH || '/ms-playwright';
  if (existsSync(pwBase)) {
    candidates.push(join(pwBase, 'chrome-headless-shell-linux64', 'chrome-headless-shell'));
    try {
      for (const entry of readdirSync(pwBase)) {
        if (entry.startsWith('chromium_headless_shell-')) {
          candidates.push(join(pwBase, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell'));
        } else if (entry.startsWith('chromium-')) {
          candidates.push(join(pwBase, entry, 'chrome-linux', 'chrome'));
        }
      }
    } catch {
      // ignore unreadable directory
    }
  }

  candidates.push(
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/local/bin/chromium',
  );

  for (const bin of candidates) {
    if (bin && existsSync(bin)) return bin;
  }
  return null;
}

function runHeadlessDumpDom(bin: string, targetUrl: string, userAgent: string, timeoutMs = 28_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const profileDir = mkdtempSync(join(tmpdir(), 'tv-chat-'));
    let settled = false;
    let totalBytes = 0;
    const chunks: Buffer[] = [];

    const args = [
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--disable-blink-features=AutomationControlled',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--lang=en-US',
      `--user-data-dir=${profileDir}`,
      `--user-agent=${userAgent}`,
      '--window-size=1440,900',
      '--virtual-time-budget=20000',
      '--dump-dom',
      targetUrl,
    ];

    const proc = spawn(bin, args, {
      shell: false,
      stdio: ['ignore', 'pipe', 'ignore'],
    });

    const cleanup = () => {
      try {
        rmSync(profileDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup errors
      }
    };

    const finish = (err: Error | null, output?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (proc.exitCode === null) {
        proc.kill('SIGKILL');
      }
      cleanup();
      if (err) reject(err);
      else resolve(output ?? '');
    };

    const timer = setTimeout(() => {
      const partial = Buffer.concat(chunks).toString('utf8');
      if (partial.length > 10_000) finish(null, partial);
      else finish(new Error('Timed out while rendering the chat page.'));
    }, timeoutMs);

    proc.stdout.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_RESPONSE_BYTES) {
        finish(new Error('Rendered chat page exceeded the maximum allowed size.'));
        return;
      }
      chunks.push(chunk);
    });

    proc.on('error', (err) => finish(err));
    proc.on('close', () => {
      finish(null, Buffer.concat(chunks).toString('utf8'));
    });
  });
}

async function renderWithChromiumBinary(targetUrl: string): Promise<{ chat: ParsedChat | null; challenged: boolean }> {
  const bin = findChromiumBinary();
  if (!bin) return { chat: null, challenged: false };

  let lastChallenged = false;
  for (let attempt = 0; attempt < DESKTOP_USER_AGENTS.length; attempt += 1) {
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, 350 + attempt * 250));
    }
    await assertSafePublicHost(targetUrl);
    const dom = await runHeadlessDumpDom(bin, targetUrl, DESKTOP_USER_AGENTS[attempt]);
    if (!dom) continue;
    if (isChallengePage(dom)) {
      lastChallenged = true;
      continue;
    }
    const parsed = extractMessagesFromHtml(dom, targetUrl, { allowBodyFallback: true });
    if (parsed?.messages.length) {
      return { chat: parsed, challenged: false };
    }
    // Rendered fine with no challenge, just no readable conversation nodes
    return { chat: null, challenged: false };
  }
  return { chat: null, challenged: lastChallenged };
}

async function renderWithOptionalPlaywright(targetUrl: string): Promise<ParsedChat | null> {
  const moduleName = 'playwright';
  const pw: any = await import(moduleName).catch(() => null);
  if (!pw) return null;
  const browser = await pw.chromium.launch({ args: ['--no-sandbox', '--disable-blink-features=AutomationControlled'] });
  try {
    const context = await browser.newContext({
      userAgent: DESKTOP_USER_AGENTS[0],
      viewport: { width: 1280, height: 900 },
    });
    const page = await context.newPage();
    await page.route('**/*', (route: any) =>
      route.request().isNavigationRequest() &&
      route.request().frame() === page.mainFrame() &&
      !isAllowedChatUrl(route.request().url())
        ? route.abort()
        : route.continue(),
    );
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 28_000 });
    await page.waitForLoadState('networkidle', { timeout: 12_000 }).catch(() => {});
    if (!isAllowedChatUrl(page.url())) throw new Error('The link redirected to an unsupported site.');
    const dom: string = await page.content();
    return extractMessagesFromHtml(dom, page.url(), { allowBodyFallback: true });
  } finally {
    await browser.close();
  }
}

let active = 0;

export async function chatLinkHandler(req: Request, res: Response) {
  const rawUrl = String(req.body?.url ?? '').trim();
  if (!isAllowedChatUrl(rawUrl)) {
    res.status(400).json({
      error:
        'Enter an https public share link from a supported AI chat (ChatGPT, Claude, Gemini, Grok, DeepSeek, Indus, Meta AI, Perplexity, Mistral, Copilot, Poe, Qwen, Kimi, Z.ai, and more).',
    });
    return;
  }
  if (PRIVATE_CHAT_PATTERNS.some((re) => re.test(rawUrl))) {
    res.status(400).json({
      error:
        'This looks like a private logged-in chat link. Share it publicly in the app, or copy the chat and tap Paste below.',
    });
    return;
  }
  if (active >= 2) {
    res.status(429).json({ error: 'Busy extracting another chat. Try again in a moment.' });
    return;
  }

  active += 1;
  try {
    await assertSafePublicHost(rawUrl);
    let finalUrl = rawUrl;
    const platform = detectPlatform(rawUrl);

    const sendChat = (chat: ParsedChat, method: 'direct' | 'browser' | 'playwright') => {
      res.json({
        platform: chat.platform ?? detectPlatform(finalUrl),
        title: chat.title,
        url: finalUrl,
        method,
        messages: chat.messages,
        attachments: chat.attachments ?? [],
        hiddenAttachmentNotice: Boolean(chat.hiddenAttachmentNotice),
      });
    };

    // 1. Fast direct ChatGPT parser (Octane __WEB_MOBILE_DATA__, React Router stream, Next.js)
    if (platform === 'ChatGPT') {
      const fastGpt = await readChatGptShare(rawUrl).catch(() => null);
      if (fastGpt?.messages.length) {
        sendChat(fastGpt, 'direct');
        return;
      }
    }

    // 1b. Fast direct Grok parser (via X's public GrokShare GraphQL endpoint, bypasses grok.com Cloudflare gate)
    if (platform === 'Grok') {
      const fastGrok = await readGrokShare(rawUrl).catch(() => null);
      if (fastGrok?.messages.length) {
        sendChat(fastGrok, 'direct');
        return;
      }
    }

    // 1c. Fast direct Claude parser (via Claude's chat_snapshots JSON endpoint: structured attachments, artifacts, file counts)
    if (platform === 'Claude') {
      const fastClaude = await readClaudeShare(rawUrl).catch(() => null);
      if (fastClaude?.messages.length) {
        sendChat(fastClaude, 'direct');
        return;
      }
    }

    // 2. Fast direct HTTP fetch (skip for client-only JS SPAs like Claude to avoid triggering bot challenges before rendering)
    let directChallenged = false;
    if (!ALWAYS_RENDER_PLATFORMS.has(platform)) {
      try {
        const fetched = await safeFetchHtml(rawUrl);
        finalUrl = fetched.finalUrl;
        if (fetched.html) {
          if (isChallengePage(fetched.html)) {
            directChallenged = true;
          } else {
            const parsed = extractMessagesFromHtml(fetched.html, finalUrl, { allowBodyFallback: false });
            if (parsed?.messages.length) {
              sendChat(parsed, 'direct');
              return;
            }
          }
        }
      } catch {
        // Proceed to headless browser rendering fallback
      }
    }

    // 3. Headless Chromium rendering (handles Claude, Gemini, Grok, DeepSeek, Meta AI, Indus, Perplexity, SPAs)
    const rendered = await renderWithChromiumBinary(finalUrl);
    if (rendered.chat?.messages.length) {
      sendChat(rendered.chat, 'browser');
      return;
    }

    // 4. Optional Playwright fallback (when deployed locally with Playwright installed)
    const pwChat = await renderWithOptionalPlaywright(finalUrl).catch(() => null);
    if (pwChat?.messages.length) {
      sendChat(pwChat, 'playwright');
      return;
    }

    const finalPlatform = detectPlatform(finalUrl);
    if (rendered.challenged || directChallenged) {
      res.status(502).json({
        error: `${finalPlatform} challenged automated access on this request. Try again in a few seconds, or copy the chat and tap Paste below.`,
      });
      return;
    }

    res.status(502).json({
      error: `Could not find readable messages in this ${finalPlatform} link. Make sure it is a public share link, or copy the chat and tap Paste below.`,
    });
  } catch (err) {
    const why = err instanceof Error ? err.message : 'Unexpected error';
    res.status(502).json({
      error: `${why} You can also copy the chat and tap Paste below.`,
    });
  } finally {
    active -= 1;
  }
}

const MAX_ASSET_BYTES = 25 * 1024 * 1024;
const ALLOWED_ASSET_MIME_RE =
  /^(image\/(png|jpe?g|webp|gif|avif|bmp|tiff?)|video\/(mp4|webm|quicktime|ogg|x-matroska)|audio\/(mpeg|mp3|wav|ogg|flac|aac|mp4|opus)|application\/(pdf|zip|x-zip-compressed|gzip|x-tar|x-7z-compressed|x-rar-compressed|vnd\.rar|octet-stream|json|xml|rtf|msword|vnd\.ms-(excel|powerpoint)|vnd\.openxmlformats-officedocument\.|epub\+zip)|text\/(plain|csv|markdown|tab-separated-values|xml))/i;

function sanitizeDownloadFilename(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+/, '').slice(0, 120);
  return cleaned || 'attachment';
}

async function assertSafeAttachmentHost(rawUrl: string): Promise<void> {
  if (!isAllowedAttachmentHost(rawUrl)) {
    throw new Error('This attachment host is not allowlisted for server download.');
  }
  const host = new URL(rawUrl).hostname;
  const records = await lookup(host, { all: true });
  if (!records.length) {
    throw new Error('Could not resolve attachment host.');
  }
  for (const rec of records) {
    if (isPrivateOrBlockedIp(rec.address)) {
      throw new Error('Blocked unsafe attachment destination.');
    }
  }
}

/** Safe SSRF-hardened proxy for downloading attachments from extracted public AI share links. */
export async function chatAssetHandler(req: Request, res: Response) {
  const rawUrl = String(req.query.url ?? '').trim();
  const requestedName = sanitizeDownloadFilename(String(req.query.name ?? 'attachment'));

  if (!isAllowedAttachmentHost(rawUrl)) {
    res.status(400).json({ error: 'Unsupported or unsafe attachment URL.' });
    return;
  }

  try {
    let current = rawUrl;
    let upstream: globalThis.Response | null = null;
    for (let hop = 0; hop <= 4; hop += 1) {
      await assertSafeAttachmentHost(current);
      const r = await fetch(current, {
        headers: {
          'User-Agent': DESKTOP_USER_AGENTS[0],
          Accept: '*/*',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(20_000),
      });
      if (r.status >= 300 && r.status < 400) {
        const loc = r.headers.get('location');
        if (!loc) break;
        const next = new URL(loc, current).toString();
        if (!isAllowedAttachmentHost(next)) {
          res.status(400).json({ error: 'Attachment redirected to an unsupported host.' });
          return;
        }
        current = next;
        continue;
      }
      upstream = r;
      break;
    }

    if (!upstream || !upstream.ok) {
      res.status(502).json({ error: `Could not download attachment (${upstream?.status ?? 'no response'}).` });
      return;
    }

    const rawMime = (upstream.headers.get('content-type') ?? 'application/octet-stream').split(';')[0].trim().toLowerCase();
    if (rawMime && !ALLOWED_ASSET_MIME_RE.test(rawMime)) {
      res.status(415).json({ error: `Attachment type "${rawMime}" is not permitted for proxy download.` });
      return;
    }

    const contentLength = Number(upstream.headers.get('content-length') || 0);
    if (contentLength > MAX_ASSET_BYTES) {
      res.status(413).json({ error: 'Attachment exceeds the 25 MB download limit.' });
      return;
    }

    const reader = upstream.body?.getReader();
    if (!reader) {
      res.status(502).json({ error: 'Empty attachment response.' });
      return;
    }

    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_ASSET_BYTES) {
          await reader.cancel();
          res.status(413).json({ error: 'Attachment exceeds the 25 MB download limit.' });
          return;
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    const payload = Buffer.concat(chunks);
    res.setHeader('Content-Type', rawMime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${requestedName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', 'sandbox');
    res.setHeader('Cache-Control', 'no-store');
    res.send(payload);
  } catch (err) {
    const why = err instanceof Error ? err.message : 'Download failed';
    res.status(502).json({ error: why });
  }
}
