import * as cheerio from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import {
  dedupeAttachments,
  extractDomAttachments,
  extractMarkdownAttachments,
  type ChatAttachment,
} from './chatAttachments';
import { parseChatGptShareDetailed, type ChatMessage, type ParsedChat } from './chatgpt';

const GENERIC_TITLES = new Set([
  'claude',
  'chatgpt',
  'check out this chat',
  'just a moment...',
  'gemini',
  'google gemini',
  'grok',
  'deepseek',
  'indus',
  'meta ai',
  'perplexity',
  'le chat',
  'mistral',
  'copilot',
  'microsoft copilot',
  'poe',
  'qwen',
  'kimi',
  'z.ai',
  'chat',
  'sign in',
  'log in',
]);

export function detectPlatform(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'chatgpt.com' || host.endsWith('.chatgpt.com') || host === 'chat.openai.com') return 'ChatGPT';
    if (host === 'claude.ai' || host.endsWith('.claude.ai')) return 'Claude';
    if (host === 'gemini.google.com' || host === 'bard.google.com' || host === 'g.co') return 'Gemini';
    if (host === 'grok.com' || host.endsWith('.grok.com') || host === 'x.com') return 'Grok';
    if (host === 'chat.deepseek.com' || host === 'deepseek.com') return 'DeepSeek';
    if (host === 'indus.sarvam.ai' || host === 'sarvam.ai' || host.endsWith('.sarvam.ai')) return 'Indus';
    if (host === 'meta.ai' || host.endsWith('.meta.ai')) return 'Meta AI';
    if (host === 'perplexity.ai' || host.endsWith('.perplexity.ai') || host === 'pplx.ai') return 'Perplexity';
    if (host === 'chat.mistral.ai' || host === 'mistral.ai') return 'Mistral';
    if (host === 'copilot.microsoft.com') return 'Copilot';
    if (host === 'poe.com' || host.endsWith('.poe.com')) return 'Poe';
    if (host === 'chat.qwen.ai' || host === 'qwenlm.ai' || host === 'qwen.ai') return 'Qwen';
    if (host === 'kimi.com' || host === 'kimi.moonshot.cn') return 'Kimi';
    if (host === 'chat.z.ai' || host === 'z.ai' || host === 'chatglm.cn') return 'Z.ai';
    if (host === 'huggingface.co') return 'HuggingChat';
    if (host === 'character.ai' || host.endsWith('.character.ai')) return 'Character.AI';
    if (host === 'you.com') return 'You.com';
    if (host === 'phind.com') return 'Phind';
    if (host === 'duck.ai') return 'Duck.ai';
    if (host === 't3.chat') return 'T3 Chat';
    if (host === 'lmarena.ai' || host === 'chat.lmsys.org') return 'Arena';
    if (host === 'notebooklm.google.com') return 'NotebookLM';
    return host;
  } catch {
    return 'AI Chat';
  }
}

export function isChallengePage(html: string): boolean {
  if (!html) return false;
  const lower = html.slice(0, 12_000).toLowerCase();
  if (lower.includes('<title>just a moment...</title>')) return true;
  if (lower.includes('window._cf_chl_opt')) return true;
  if (lower.includes('/api/challenge_redirect')) return true;
  if (lower.includes('cf-browser-verification') || lower.includes('challenge-error-text')) return true;
  if (lower.includes('enable javascript and cookies to continue') && html.length < 120_000) return true;
  if (lower.includes('checking your browser before accessing') && html.length < 120_000) return true;
  return false;
}

export function isLoginWall(text: string, messageCount: number): boolean {
  if (messageCount >= 2) return false;
  const t = text.toLowerCase().trim();
  if (t.length < 80) {
    if (/\b(sign in|log in|login|just a moment|access denied|403 forbidden|404 not found)\b/.test(t)) {
      return true;
    }
  }
  if (t.length < 600 && /(sign in to continue|log in to continue|create an account to view|continue with google|don't have an account)/i.test(t)) {
    return true;
  }
  return false;
}

function normalizeText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractTitle($: cheerio.CheerioAPI): string | undefined {
  const candidates = [
    $('h1').first().text(),
    $('meta[property="og:title"]').attr('content') ?? '',
    $('title').first().text(),
  ];
  for (const raw of candidates) {
    const t = raw
      .replace(/\s*[|\-–—]\s*(Claude|ChatGPT|Gemini|Grok|DeepSeek|Perplexity|Meta AI|Mistral|Poe|Qwen|Kimi|Indus)\s*$/i, '')
      .trim();
    if (!t || t.length < 2 || t.length > 180) continue;
    if (GENERIC_TITLES.has(t.toLowerCase())) continue;
    return t;
  }
  return undefined;
}

const CHROME_REMOVE_SELECTOR = [
  'script',
  'style',
  'noscript',
  'svg',
  'button',
  'nav',
  'footer',
  'iframe',
  '[hidden]',
  '[aria-hidden="true"]',
  '.sr-only',
  '[role="toolbar"]',
  '[data-find-omitted]',
  '[data-cds="TurnStatus"]',
  '[data-testid="code-block-copy"]',
  '[data-testid="copy-turn-action-button"]',
  '[class*="copy-button"]',
  '[class*="action-bar"]',
  '[class*="feedback"]',
  'time',
].join(',');

/** Convert an HTML element to clean markdown-friendly plain text, preserving code blocks & paragraphs. */
function elementToText($: cheerio.CheerioAPI, el: Element): string {
  const clone = $(el).clone();
  clone.find(CHROME_REMOVE_SELECTOR).remove();

  // Preserve fenced code blocks cleanly
  clone.find('pre').each((_, pre) => {
    const $pre = $(pre);
    const $code = $pre.find('code').first();
    const codeText = ($code.length ? $code.text() : $pre.text()).replace(/\n$/, '');
    const cls = ($code.attr('class') ?? $pre.attr('class') ?? '').toLowerCase();
    const langMatch = cls.match(/language-([a-z0-9_+-]+)/);
    const lang = langMatch ? langMatch[1] : '';
    $pre.replaceWith(`\n\n\`\`\`${lang}\n${codeText}\n\`\`\`\n\n`);
  });

  const blockTags = new Set([
    'p',
    'div',
    'section',
    'article',
    'li',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'blockquote',
    'tr',
    'hr',
  ]);

  const walk = (node: AnyNode): string => {
    if (node.type === 'text') return node.data ?? '';
    if (node.type !== 'tag') return '';
    const tag = node.name.toLowerCase();
    if (tag === 'br') return '\n';
    if (tag === 'hr') return '\n---\n';
    if (tag === 'td' || tag === 'th') {
      return `${(node.children ?? []).map(walk).join('')} | `;
    }
    const inner = (node.children ?? []).map(walk).join('');
    if (tag === 'li') {
      const cleaned = inner.trim();
      return cleaned ? `\n- ${cleaned}` : '';
    }
    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag[1]);
      const cleaned = inner.trim();
      return cleaned ? `\n\n${'#'.repeat(level)} ${cleaned}\n\n` : '';
    }
    if (tag === 'blockquote') {
      const cleaned = inner.trim();
      return cleaned ? `\n\n> ${cleaned.replace(/\n/g, '\n> ')}\n\n` : '';
    }
    if (blockTags.has(tag)) {
      return `\n${inner}\n`;
    }
    return inner;
  };

  return normalizeText(clone.contents().toArray().map(walk).join(''));
}

function normalizeRole(raw: unknown): 'user' | 'assistant' | null {
  if (typeof raw !== 'string') return null;
  const r = raw.trim().toLowerCase();
  if (['user', 'human', 'prompt', 'query', 'question', 'you'].includes(r)) return 'user';
  if (['assistant', 'model', 'ai', 'bot', 'response', 'answer', 'claude', 'chatgpt', 'gemini', 'grok', 'deepseek', 'indus'].includes(r)) {
    return 'assistant';
  }
  return null;
}

function extractValueText(val: unknown): string {
  if (typeof val === 'string') return normalizeText(val);
  if (Array.isArray(val)) {
    const parts = val
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          if (obj.type === 'thinking' || obj.type === 'thought') return '';
          if (typeof obj.text === 'string') return obj.text;
          if (typeof obj.content === 'string') return obj.content;
          if (typeof obj.markdown === 'string') return obj.markdown;
          if (Array.isArray(obj.parts)) return extractValueText(obj.parts);
        }
        return '';
      })
      .filter(Boolean);
    return normalizeText(parts.join('\n\n'));
  }
  if (val && typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (Array.isArray(obj.parts)) return extractValueText(obj.parts);
    if (typeof obj.text === 'string') return normalizeText(obj.text);
    if (typeof obj.content === 'string') return normalizeText(obj.content);
    if (typeof obj.markdown === 'string') return normalizeText(obj.markdown);
    if (typeof obj.answer === 'string') return normalizeText(obj.answer);
  }
  return '';
}

function isLikelyMessageArray(arr: unknown[]): ChatMessage[] | null {
  if (arr.length < 1 || arr.length > 2000) return null;
  const out: ChatMessage[] = [];
  let roleHits = 0;
  for (const item of arr) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    // Pattern A: Perplexity-style { query_str, answer / blocks / text }
    if (typeof obj.query_str === 'string' && obj.query_str.trim()) {
      out.push({ role: 'user', text: normalizeText(obj.query_str) });
      const ans =
        extractValueText(obj.answer) ||
        extractValueText(obj.text) ||
        extractValueText(obj.blocks);
      if (ans) out.push({ role: 'assistant', text: ans });
      roleHits += 2;
      continue;
    }
    // Pattern B: Standard { role/sender/author, text/content/message/parts }
    const roleRaw =
      obj.role ??
      obj.sender ??
      obj.author_role ??
      (obj.author && typeof obj.author === 'object' ? (obj.author as Record<string, unknown>).role : obj.author);
    const role = normalizeRole(roleRaw);
    if (!role) continue;
    const text =
      extractValueText(obj.content) ||
      extractValueText(obj.text) ||
      extractValueText(obj.message) ||
      extractValueText(obj.parts) ||
      extractValueText(obj.body) ||
      extractValueText(obj.markdown);
    if (!text) continue;
    out.push({ role, text });
    roleHits += 1;
  }
  // Require at least 2 valid role turns (or 1 long user/assistant turn) so we skip random UI arrays
  if (roleHits >= 2 && out.some((m) => m.text.length >= 12)) return out;
  return null;
}

function extractMessagesFromJsonTree(root: unknown): ChatMessage[] {
  let best: ChatMessage[] = [];
  const visited = new Set<object>();
  const stack: unknown[] = [root];
  let steps = 0;

  while (stack.length && steps < 25_000) {
    steps += 1;
    const cur = stack.pop();
    if (!cur || typeof cur !== 'object') continue;
    if (visited.has(cur as object)) continue;
    visited.add(cur as object);

    if (Array.isArray(cur)) {
      const maybe = isLikelyMessageArray(cur);
      if (maybe && maybe.length > best.length) {
        best = maybe;
      }
      for (let i = 0; i < Math.min(cur.length, 500); i += 1) {
        if (cur[i] && typeof cur[i] === 'object') stack.push(cur[i]);
      }
    } else {
      const vals = Object.values(cur as Record<string, unknown>);
      for (let i = 0; i < Math.min(vals.length, 200); i += 1) {
        if (vals[i] && typeof vals[i] === 'object') stack.push(vals[i]);
      }
    }
  }
  return best;
}

function extractFromEmbeddedJson($: cheerio.CheerioAPI, html: string): ChatMessage[] {
  let best: ChatMessage[] = [];
  const consider = (msgs: ChatMessage[]) => {
    if (msgs.length > best.length) best = msgs;
  };

  $('script[type="application/json"], script#__NEXT_DATA__').each((_, el) => {
    const raw = $(el).html();
    if (!raw || raw.length < 40 || raw.length > 10_000_000) return;
    try {
      const parsed = JSON.parse(raw);
      consider(extractMessagesFromJsonTree(parsed));
    } catch {
      // Ignore non-JSON or truncated script
    }
  });

  // Also check Next.js App Router flight payloads (self.__next_f.push)
  if (best.length < 2 && html.includes('__next_f.push')) {
    const chunks: string[] = [];
    for (const m of html.matchAll(/self\.__next_f\.push\(\[\d+,\s*("(?:\\.|[^"\\])*")\]\)/g)) {
      try {
        chunks.push(JSON.parse(m[1]));
      } catch {
        // ignore
      }
    }
    if (chunks.length) {
      const joined = chunks.join('\n');
      for (const line of joined.split('\n')) {
        const colon = line.indexOf(':');
        if (colon < 0 || colon > 8) continue;
        const payload = line.slice(colon + 1).trim();
        if (!payload.startsWith('{') && !payload.startsWith('[')) continue;
        if (payload.length < 60 || !/(role|sender|chat_messages|query_str|messages)/i.test(payload)) continue;
        try {
          consider(extractMessagesFromJsonTree(JSON.parse(payload)));
        } catch {
          // ignore
        }
      }
    }
  }

  return best;
}

function dedupeConsecutive(messages: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const m of messages) {
    const text = normalizeText(m.text);
    const hasAtts = Boolean(m.attachments?.length);
    if (!text && !hasAtts) continue;
    const prev = out[out.length - 1];
    if (prev && prev.role === m.role && prev.text === text && !hasAtts && !prev.attachments?.length) continue;
    out.push({
      role: m.role,
      text: text || `[${(m.attachments ?? []).map((a) => a.name).join(', ')}]`,
      attachments: hasAtts ? dedupeAttachments(m.attachments!) : undefined,
    });
  }
  return out;
}

function finalizeMessages(
  platform: string,
  title: string | undefined,
  rawMessages: ChatMessage[],
  baseUrl: string,
): ParsedChat | null {
  const messages = dedupeConsecutive(rawMessages).map((m, idx) => {
    const mdAtts = extractMarkdownAttachments(m.text, baseUrl, idx);
    const combined = dedupeAttachments([
      ...(m.attachments ?? []).map((a) => ({ ...a, messageIndex: idx })),
      ...mdAtts,
    ]);
    return {
      ...m,
      attachments: combined.length ? combined : undefined,
    };
  });
  if (!messages.length) return null;
  const allAttachments = dedupeAttachments(messages.flatMap((m) => m.attachments ?? []));
  const hiddenAttachmentNotice = allAttachments.some((a) => a.hidden);
  return {
    platform,
    title,
    messages,
    attachments: allAttachments.length ? allAttachments : undefined,
    hiddenAttachmentNotice: hiddenAttachmentNotice || undefined,
  };
}

function extractClaudeDom($: cheerio.CheerioAPI, baseUrl: string): ChatMessage[] {
  const articles = $('article[data-perf-row="human"], article[data-perf-row="assistant"]').toArray();
  if (articles.length > 0) {
    const out: ChatMessage[] = [];
    for (const art of articles) {
      const $art = $(art);
      const perf = $art.attr('data-perf-row');
      const domAtts = extractDomAttachments($, art, baseUrl, out.length);
      if (perf === 'human') {
        const userEl = $art.find('[data-testid="user-message"]').first();
        const text = elementToText($, (userEl[0] as Element | undefined) ?? art);
        if (text || domAtts.length) {
          out.push({
            role: 'user',
            text,
            attachments: domAtts.length ? domAtts : undefined,
          });
        }
      } else {
        const wordBlocks = $art.find('[data-reply-words="true"]').toArray();
        let text = '';
        if (wordBlocks.length > 0) {
          text = wordBlocks
            .map((wb) => elementToText($, wb))
            .filter(Boolean)
            .join('\n\n');
        } else {
          const asstEl = $art.find('[data-testid="assistant-message"], [data-cds="AssistantMessage"]').first();
          text = elementToText($, (asstEl[0] as Element | undefined) ?? art);
        }
        if (text || domAtts.length) {
          out.push({
            role: 'assistant',
            text,
            attachments: domAtts.length ? domAtts : undefined,
          });
        }
      }
    }
    if (out.length > 0) return dedupeConsecutive(out);
  }

  // Fallback for older Claude DOM structure
  const legacySelector = '[data-testid="user-message"], [data-testid="assistant-message"], .font-claude-response, .font-claude-message';
  const legacyNodes = $(legacySelector)
    .toArray()
    .filter((n) => $(n).parents(legacySelector).length === 0);
  const legacyOut: ChatMessage[] = [];
  for (const node of legacyNodes) {
    if (node.type !== 'tag') continue;
    const role = $(node).is('[data-testid="user-message"]') ? 'user' : 'assistant';
    const text = elementToText($, node);
    const domAtts = extractDomAttachments($, node, baseUrl, legacyOut.length);
    if (text || domAtts.length) {
      legacyOut.push({
        role,
        text,
        attachments: domAtts.length ? domAtts : undefined,
      });
    }
  }
  return dedupeConsecutive(legacyOut);
}

function extractBySelectors(
  $: cheerio.CheerioAPI,
  selector: string,
  roleOf: ($el: cheerio.Cheerio<Element>) => string,
  baseUrl: string,
): ChatMessage[] {
  const nodes = $(selector)
    .toArray()
    .filter((n) => $(n).parents(selector).length === 0);
  const out: ChatMessage[] = [];
  for (const node of nodes) {
    if (node.type !== 'tag') continue;
    const $el = $(node);
    const text = elementToText($, node);
    const domAtts = extractDomAttachments($, node, baseUrl, out.length);
    if (!text && !domAtts.length) continue;
    out.push({
      role: roleOf($el),
      text,
      attachments: domAtts.length ? domAtts : undefined,
    });
  }
  return dedupeConsecutive(out);
}

function extractGenericDom($: cheerio.CheerioAPI, platform: string, baseUrl: string): ChatMessage[] {
  if (platform === 'Claude') {
    const claude = extractClaudeDom($, baseUrl);
    if (claude.length) return claude;
  }

  // ChatGPT DOM
  const gpt = extractBySelectors(
    $,
    '[data-message-author-role]',
    ($el) => normalizeRole($el.attr('data-message-author-role')) ?? 'message',
    baseUrl,
  );
  if (gpt.length) return gpt;

  // Gemini DOM
  const gemini = extractBySelectors(
    $,
    'user-query, model-response, [data-test-id="user-query"], [data-test-id="model-response"]',
    ($el) => {
      const tag = $el.prop('tagName')?.toLowerCase() ?? '';
      return tag === 'user-query' || $el.attr('data-test-id') === 'user-query' ? 'user' : 'assistant';
    },
    baseUrl,
  );
  if (gemini.length) return gemini;

  // Claude DOM even if URL was a redirect/mirror
  const claudeAny = extractClaudeDom($, baseUrl);
  if (claudeAny.length) return claudeAny;

  // DeepSeek DOM
  const deepseek = extractBySelectors(
    $,
    '.ds-message, [class*="ds-markdown"]',
    ($el) => {
      const cls = ($el.attr('class') ?? '').toLowerCase();
      if (cls.includes('ds-markdown')) return 'assistant';
      if ($el.find('[class*="ds-markdown"]').length > 0) return 'assistant';
      return 'user';
    },
    baseUrl,
  );
  if (deepseek.length) return deepseek;

  // Grok DOM
  const grok = extractBySelectors(
    $,
    '.message-bubble, [class*="response-content-markdown"]',
    ($el) => {
      const cls = ($el.attr('class') ?? '').toLowerCase();
      if (cls.includes('response-content-markdown') || cls.includes('assistant')) return 'assistant';
      if (cls.includes('user')) return 'user';
      return 'message';
    },
    baseUrl,
  );
  if (grok.length) return grok;

  // Perplexity DOM (queries + prose answers)
  if (platform === 'Perplexity') {
    const pplx = extractBySelectors(
      $,
      'h1, [data-testid="query"], .prose, [class*="prose"]',
      ($el) => ($el.is('h1, [data-testid="query"]') ? 'user' : 'assistant'),
      baseUrl,
    );
    if (pplx.length >= 2) return pplx;
  }

  // Generic semantic role attributes (works on Indus, Meta AI, Mistral, Copilot, Qwen, Kimi, Z.ai, etc.)
  const roleAttrs = extractBySelectors(
    $,
    '[data-role], [data-author], [data-sender], [data-message-role]',
    ($el) => {
      const r =
        $el.attr('data-role') ??
        $el.attr('data-author') ??
        $el.attr('data-sender') ??
        $el.attr('data-message-role');
      return normalizeRole(r) ?? 'message';
    },
    baseUrl,
  );
  if (roleAttrs.length >= 2) return roleAttrs;

  // Generic user/assistant message class or testid patterns
  const classPatterns = extractBySelectors(
    $,
    '[data-testid*="user-message"], [data-testid*="assistant-message"], [data-testid*="prompt"], [data-testid*="response"], [class*="user-message"], [class*="assistant-message"], [class*="bot-message"], [class*="human-message"]',
    ($el) => {
      const sig = `${$el.attr('data-testid') ?? ''} ${$el.attr('class') ?? ''}`.toLowerCase();
      if (sig.includes('user') || sig.includes('human') || sig.includes('prompt')) return 'user';
      return 'assistant';
    },
    baseUrl,
  );
  if (classPatterns.length >= 2) return classPatterns;

  // Markdown / prose message blocks
  const prose = extractBySelectors(
    $,
    'main article, main .prose, main .markdown, main [class*="message-content"]',
    () => 'message',
    baseUrl,
  );
  if (prose.length >= 2) return prose;

  return [];
}

/** Extract conversation messages and metadata from raw or rendered HTML. */
export function extractMessagesFromHtml(
  html: string,
  url: string,
  options?: { allowBodyFallback?: boolean },
): ParsedChat | null {
  if (!html || isChallengePage(html)) return null;
  const platform = detectPlatform(url);

  // Fast specialized ChatGPT parser first
  if (platform === 'ChatGPT') {
    const gptParsed = parseChatGptShareDetailed(html);
    if (gptParsed?.messages.length) {
      return { ...gptParsed, platform };
    }
  }

  const $ = cheerio.load(html);
  const title = extractTitle($);

  // 1. Platform & generic DOM selectors
  const domMessages = extractGenericDom($, platform, url);
  if (domMessages.length > 0) {
    return finalizeMessages(platform, title, domMessages, url);
  }

  // 2. Embedded JSON payloads (Next.js, App Router flight streams, application/json)
  const jsonMessages = extractFromEmbeddedJson($, html);
  if (jsonMessages.length > 0) {
    return finalizeMessages(platform, title, jsonMessages, url);
  }

  // 3. Optional visible main-body fallback (only after real JS rendering)
  if (options?.allowBodyFallback) {
    const mainEl = ($('main')[0] ?? $('article')[0] ?? $('body')[0]) as Element | undefined;
    if (mainEl) {
      const bodyText = elementToText($, mainEl);
      const domAtts: ChatAttachment[] = extractDomAttachments($, mainEl, url, 0);
      if ((bodyText && bodyText.length >= 60 && !isLoginWall(bodyText, 0)) || domAtts.length > 0) {
        return finalizeMessages(
          platform,
          title,
          [{ role: 'transcript', text: bodyText, attachments: domAtts.length ? domAtts : undefined }],
          url,
        );
      }
    }
  }

  return null;
}
