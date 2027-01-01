import { CHAT_HOSTS, parseChatUrl, type Chat, type ChatMessage } from './src/core/chatLink';

// Matches both sides of a conversation; results come back in page order.
const SELECTORS: Record<string, { all: string; user: string }> = {
  ChatGPT: { all: '[data-message-author-role]', user: '[data-message-author-role="user"]' },
  Claude: { all: '[data-testid="user-message"], .font-claude-response', user: '[data-testid="user-message"]' },
  Gemini: { all: 'user-query, model-response', user: 'user-query' },
};

export async function fetchChat(input: string): Promise<Chat> {
  const url = parseChatUrl(input);
  if (!url) throw new Error('Paste an https share link from a supported AI app.');
  const source = CHAT_HOSTS[url.hostname];
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    if (!parseChatUrl(page.url())) throw new Error('The link redirected to an unsupported site.');
    const sel = SELECTORS[source];
    let messages: ChatMessage[] = sel
      ? await page.$$eval(sel.all, (els, user) => els.map((el) => ({
          role: el.matches(user) ? ('user' as const) : ('assistant' as const),
          text: (el as HTMLElement).innerText.trim(),
        })).filter((m) => m.text), sel.user)
      : [];
    if (!messages.length) {
      const text = (await page.innerText('main').catch(() => page.innerText('body'))).trim();
      if (text.length < 200 || /just a moment|verify you are human/i.test(text)) {
        throw new Error('The site blocked the request or the chat is private.');
      }
      messages = [{ role: 'page', text }];
    }
    return { title: (await page.title()) || `${source} chat`, source, url: url.href, messages };
  } finally {
    await browser.close();
  }
}
