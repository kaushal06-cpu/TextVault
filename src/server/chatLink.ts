import type { Request, Response } from 'express';
import { readChatGptShare } from './chatgpt';

const HOSTS = [
  'chatgpt.com', 'chat.openai.com', 'claude.ai', 'gemini.google.com', 'g.co', 'grok.com', 'x.com',
  'chat.deepseek.com', 'meta.ai', 'perplexity.ai', 'chat.mistral.ai', 'copilot.microsoft.com',
  'poe.com', 'chat.qwen.ai', 'kimi.com', 'chat.z.ai',
];

function allowed(raw: string): boolean {
  try {
    const u = new URL(raw);
    const host = u.hostname.replace(/^www\./, '');
    return u.protocol === 'https:' && !u.port && HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

// Runs inside the rendered page. Site markup changes often, so fall back to all visible text.
const SCRAPE = `(() => {
  const q = '[data-message-author-role],[data-testid="user-message"],.font-claude-response,user-query,model-response,.message-bubble';
  const nodes = [...document.querySelectorAll(q)].filter((n) => !n.parentElement.closest(q));
  return nodes.map((n) => ({
    role: n.getAttribute('data-message-author-role')
      || (n.matches('[data-testid="user-message"],user-query') ? 'user'
      : n.matches('.message-bubble') ? 'message' : 'assistant'),
    text: n.innerText.trim(),
  })).filter((m) => m.text);
})()`;

async function render(url: string) {
  const moduleName = 'playwright'; // optional dependency
  const pw: any = await import(moduleName).catch(() => null);
  if (!pw) return null;
  const browser = await pw.chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route('**/*', (route: any) =>
      route.request().isNavigationRequest() && route.request().frame() === page.mainFrame() && !allowed(route.request().url())
        ? route.abort()
        : route.continue(),
    );
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    if (!allowed(page.url())) throw new Error('The link redirected to an unsupported site.');
    const found = await page.evaluate(SCRAPE);
    if (found.length) return found;
    const text: string = await page.evaluate('document.body.innerText');
    return [{ role: 'transcript', text: text.trim() }];
  } finally {
    await browser.close();
  }
}

// Private chats need the owner's login, so a server only ever gets the sign-in page.
const PRIVATE = /^https:\/\/(claude\.ai\/chat|chatgpt\.com\/c)\//;

let active = 0;

export async function chatLinkHandler(req: Request, res: Response) {
  const url = String(req.body?.url ?? '').trim();
  if (!allowed(url)) {
    res.status(400).json({ error: 'Enter an https share link from a supported AI chat app.' });
    return;
  }
  if (PRIVATE.test(url)) {
    res.status(400).json({ error: 'This is a private chat link. Open /save-chat.html on this app and use the Save chat bookmark.' });
    return;
  }
  if (active >= 2) {
    res.status(429).json({ error: 'Busy. Try again in a moment.' });
    return;
  }
  active++;
  try {
    const messages = (await readChatGptShare(url)) ?? (await render(url));
    if (!messages?.[0]?.text) throw new Error('This link could not be read. You can use the bookmark at /save-chat.html.');
    res.json({ messages });
  } catch (err) {
    const why = err instanceof Error ? err.message : 'Unknown error';
    res.status(502).json({ error: `${why} Open the link, select all, copy, and paste it below.` });
  } finally {
    active--;
  }
}
