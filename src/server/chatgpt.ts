// ChatGPT share pages keep the chat inside <script> tags, as React Router's indexed JSON stream.
export function parseChatGptShare(html: string) {
  let stream = '';
  for (const m of html.matchAll(/streamController\.enqueue\(("[^"\\]*(?:\\.[^"\\]*)*")\)/g)) stream += JSON.parse(m[1]);
  if (!stream) return [];

  const table: any[] = JSON.parse(stream.split('\n')[0]);
  const memo = new Map<number, any>();
  let chain: any[] = [];
  const get = (i: number): any => {
    if (i < 0) return null;
    if (memo.has(i)) return memo.get(i);
    const v = table[i];
    if (!v || typeof v !== 'object') return v;
    const out: any = Array.isArray(v) ? [] : {};
    memo.set(i, out);
    if (!Array.isArray(v)) {
      for (const [k, x] of Object.entries(v)) out[table[Number(k.slice(1))]] = get(x as number);
      if (Array.isArray(out.linear_conversation)) chain = out.linear_conversation;
    } else if (typeof v[0] !== 'string') {
      for (const x of v) out.push(get(x));
    }
    return out;
  };
  get(0);

  return chain.flatMap(({ message: m }: any) => {
    const role: string = m?.author?.role;
    if ((role !== 'user' && role !== 'assistant') || m.metadata?.is_visually_hidden_from_conversation) return [];
    if (m.recipient && m.recipient !== 'all') return [];
    if (!['text', 'multimodal_text'].includes(m.content?.content_type)) return [];
    const text = (m.content.parts ?? []).map((p: unknown) => (typeof p === 'string' ? p : '[attachment]')).join('\n').trim();
    return text ? [{ role, text }] : [];
  });
}

export async function readChatGptShare(url: string) {
  const u = new URL(url);
  if (!/^(www\.)?(chatgpt\.com|chat\.openai\.com)$/.test(u.hostname) || !u.pathname.startsWith('/share/')) return null;
  const r = await fetch(`https://chatgpt.com${u.pathname}`, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36',
      Accept: 'text/html',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw new Error(`ChatGPT answered with status ${r.status}.`);
  const messages = parseChatGptShare(await r.text());
  if (!messages.length) throw new Error('ChatGPT sent the page without readable chat data.');
  return messages;
}
