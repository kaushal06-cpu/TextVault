export interface ChatMessage { role: 'user' | 'assistant' | 'page'; text: string }
export interface Chat { title: string; source: string; url: string; messages: ChatMessage[] }

export const CHAT_HOSTS: Record<string, string> = {
  'chatgpt.com': 'ChatGPT', 'chat.openai.com': 'ChatGPT', 'claude.ai': 'Claude',
  'gemini.google.com': 'Gemini', 'g.co': 'Gemini', 'chat.deepseek.com': 'DeepSeek',
  'grok.com': 'Grok', 'x.com': 'Grok', 'meta.ai': 'Meta AI', 'www.meta.ai': 'Meta AI',
  'perplexity.ai': 'Perplexity', 'www.perplexity.ai': 'Perplexity', 'chat.mistral.ai': 'Mistral',
  'copilot.microsoft.com': 'Copilot', 'poe.com': 'Poe', 'chat.qwen.ai': 'Qwen', 'kimi.com': 'Kimi', 'www.kimi.com': 'Kimi',
};

export function parseChatUrl(input: string): URL | null {
  try {
    const u = new URL(input.trim());
    return u.protocol === 'https:' && !u.port && Object.hasOwn(CHAT_HOSTS, u.hostname) ? u : null;
  } catch { return null; }
}

const who = (c: Chat, m: ChatMessage) => (m.role === 'user' ? 'You' : m.role === 'assistant' ? c.source : 'Page text');
export const toText = (c: Chat) => `${c.title}\n${c.url}\n\n` + c.messages.map((m) => `${who(c, m)}:\n${m.text}`).join('\n\n');
export const toMarkdown = (c: Chat) => `# ${c.title}\n\n${c.url}\n\n` + c.messages.map((m) => `## ${who(c, m)}\n\n${m.text}`).join('\n\n');
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
export const toPrintHtml = (c: Chat) =>
  `<!doctype html><meta charset="utf-8"><title>${esc(c.title)}</title><style>body{font:14px/1.5 system-ui;margin:24px}pre{white-space:pre-wrap;font:inherit}</style><h1>${esc(c.title)}</h1>` +
  c.messages.map((m) => `<h3>${esc(who(c, m))}</h3><pre>${esc(m.text)}</pre>`).join('');
