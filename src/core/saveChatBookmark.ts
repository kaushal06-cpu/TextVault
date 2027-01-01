/**
 * Generates the local Save chat + files bookmarklet code and optional standalone HTML guide.
 * Runs completely inside the user's own logged-in chat tab without leaving TextVault.
 */

const SAVE_CHAT_SCRIPT = String.raw`async function saveChat() {
  var host = location.hostname.replace(/^www\./, '').toLowerCase();
  var sites = {
    'chatgpt.com': ['[data-message-author-role]', '[data-message-author-role="user"]'],
    'chat.openai.com': ['[data-message-author-role]', '[data-message-author-role="user"]'],
    'claude.ai': ['article[data-perf-row="human"], article[data-perf-row="assistant"], [data-testid="user-message"], [data-testid="assistant-message"], .font-claude-response', 'article[data-perf-row="human"], [data-testid="user-message"]'],
    'gemini.google.com': ['user-query, model-response, [data-test-id="user-query"], [data-test-id="model-response"]', 'user-query, [data-test-id="user-query"]'],
    'grok.com': ['.message-bubble, [class*="response-content-markdown"]', '[class*="user"]'],
    'chat.deepseek.com': ['.ds-message, [class*="ds-markdown"]', '.ds-message:not(:has([class*="ds-markdown"]))'],
    'indus.sarvam.ai': ['[data-message-author-role], [data-role], [class*="user-message"], [class*="assistant-message"], main .prose', '[data-message-author-role="user"], [data-role="user"], [class*="user-message"]'],
    'meta.ai': ['[data-testid*="prompt"], [data-testid*="response"], [role="article"]', '[data-testid*="prompt"]'],
    'perplexity.ai': ['h1, [data-testid="query"], .prose, [class*="prose"]', 'h1, [data-testid="query"]'],
    'chat.mistral.ai': ['[data-message-author-role], [data-role], [class*="message"]', '[data-message-author-role="user"], [data-role="user"]'],
    'copilot.microsoft.com': ['[data-content="user-message"], [data-content="ai-message"], [data-testid*="message"]', '[data-content="user-message"]'],
    'poe.com': ['[class*="Message_humanMessageBubble"], [class*="Message_botMessageBubble"]', '[class*="Message_humanMessageBubble"]'],
    'chat.qwen.ai': ['[data-role], [class*="user-message"], [class*="assistant-message"], .markdown-body', '[data-role="user"], [class*="user-message"]'],
    'kimi.com': ['[class*="segment-user"], [class*="segment-assistant"], [class*="chat-content-item"]', '[class*="segment-user"]'],
    'chat.z.ai': ['[data-role], [class*="user-message"], [class*="assistant-message"], .markdown-prose', '[data-role="user"], [class*="user-message"]']
  };
  var site = sites[host];
  var extRe = /\.(png|jpe?g|webp|gif|svg|mp4|webm|mov|mp3|wav|ogg|pdf|zip|rar|7z|tar|gz|docx?|xlsx?|pptx?|csv|txt|md|json)(?:$|[?#])/i;
  var wait = function () { return new Promise(function (r) { setTimeout(r, 550); }); };
  var classify = function (url, name, mime) {
    var s = (name || '') + ' ' + (url || '');
    var m = (mime || '').toLowerCase();
    if (m === 'image/gif' || /\.gif(?:$|[?#])/i.test(s)) return 'gif';
    if (m.indexOf('image/') === 0 || /\.(png|jpe?g|webp|svg|avif|bmp)(?:$|[?#])/i.test(s)) return 'image';
    if (m.indexOf('video/') === 0 || /\.(mp4|webm|mov|m4v|mkv)(?:$|[?#])/i.test(s)) return 'video';
    if (m.indexOf('audio/') === 0 || /\.(mp3|wav|ogg|m4a|flac)(?:$|[?#])/i.test(s)) return 'audio';
    if (m === 'application/pdf' || /\.pdf(?:$|[?#])/i.test(s)) return 'pdf';
    if (/zip|rar|7z|tar|gzip/i.test(m) || /\.(zip|rar|7z|tar|gz)(?:$|[?#])/i.test(s)) return 'archive';
    if (/word|excel|powerpoint|officedocument|csv|json|markdown|text/i.test(m) || /\.(docx?|xlsx?|pptx?|csv|txt|md|json)(?:$|[?#])/i.test(s)) return 'document';
    return 'file';
  };
  var cleanText = function (el) {
    var clone = el.cloneNode(true);
    clone.querySelectorAll('button, svg, script, style, .sr-only, [data-find-omitted], [data-cds="TurnStatus"], [role="toolbar"], time').forEach(function (n) { n.remove(); });
    return (clone.innerText || clone.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
  };
  var extractAtts = function (el) {
    var out = [];
    var seen = {};
    var add = function (name, url, mime) {
      if (!url || !/^https?:|^blob:|^data:image\//i.test(url) || seen[url]) return;
      seen[url] = 1;
      out.push({ name: (name || 'attachment').trim().slice(0, 140), kind: classify(url, name, mime), mimeType: mime || undefined, url: url });
    };
    el.querySelectorAll('img').forEach(function (img) {
      if ((img.naturalWidth || img.width || 99) < 48) return;
      if (/avatar|favicon|logo|emoji|sprite/i.test((img.src || '') + ' ' + (img.alt || ''))) return;
      add(img.alt || 'image.png', img.currentSrc || img.src, '');
    });
    el.querySelectorAll('video').forEach(function (v) {
      var s = v.querySelector('source');
      add(v.title || 'video.mp4', v.currentSrc || v.src || (s && s.src), s && s.type);
    });
    el.querySelectorAll('audio').forEach(function (a) {
      var s = a.querySelector('source');
      add(a.title || 'audio.mp3', a.currentSrc || a.src || (s && s.src), s && s.type);
    });
    el.querySelectorAll('a[href]').forEach(function (a) {
      if (a.hasAttribute('download') || extRe.test(a.href)) add(a.download || a.textContent || 'file', a.href, '');
    });
    return out;
  };
  var triggerDownload = function (blob, filename) {
    var objUrl = URL.createObjectURL(blob);
    var dl = document.createElement('a');
    dl.href = objUrl;
    dl.download = filename;
    document.body.appendChild(dl);
    dl.click();
    dl.remove();
    setTimeout(function () { URL.revokeObjectURL(objUrl); }, 2000);
  };
  var box = document.createElement('div');
  box.style.cssText = 'position:fixed;top:8px;right:8px;z-index:2147483647;background:#111;color:#fff;padding:8px 12px;border-radius:6px;font:14px sans-serif';
  document.body.appendChild(box);

  var claudeMatch = host === 'claude.ai' ? location.pathname.match(/^\/chat\/([0-9a-f-]{8,64})/i) : null;
  if (claudeMatch) {
    try {
      box.textContent = 'Reading logged-in Claude chat & files...';
      var orgsResp = await fetch('/api/organizations', { credentials: 'include' });
      if (orgsResp.ok) {
        var orgs = await orgsResp.json();
        var conv = null;
        for (var oi = 0; oi < (orgs || []).length && !conv; oi++) {
          var orgId = orgs[oi] && orgs[oi].uuid;
          if (!orgId) continue;
          var cResp = await fetch('/api/organizations/' + encodeURIComponent(orgId) + '/chat_conversations/' + encodeURIComponent(claudeMatch[1]) + '?tree=True&rendering_mode=messages&render_all_tools=true', { credentials: 'include' });
          if (cResp.ok) conv = await cResp.json();
        }
        if (conv && Array.isArray(conv.chat_messages) && conv.chat_messages.length) {
          var cMsgs = [];
          var cAllAtts = [];
          for (var ci = 0; ci < conv.chat_messages.length; ci++) {
            var cm = conv.chat_messages[ci];
            var role = (cm.sender === 'human' || cm.sender === 'user') ? 'user' : 'assistant';
            var textParts = [];
            if (Array.isArray(cm.content)) {
              cm.content.forEach(function (blk) {
                if (blk && blk.type === 'text' && blk.text) textParts.push(blk.text.trim());
              });
            }
            var bodyText = textParts.join('\n\n') || (cm.text || '').trim();
            var mAtts = [];
            (cm.attachments || []).forEach(function (a) {
              var nm = a.file_name || a.name || 'attachment.txt';
              var tc = typeof a.extracted_content === 'string' && a.extracted_content.length <= 2 * 1024 * 1024 ? a.extracted_content : undefined;
              var item = { name: nm, kind: classify('', nm, a.file_type || ''), mimeType: a.file_type || (tc ? 'text/plain;charset=utf-8' : undefined), sizeBytes: a.file_size || (tc ? tc.length : undefined), textContent: tc, messageIndex: cMsgs.length };
              mAtts.push(item);
              cAllAtts.push(item);
            });
            (cm.files || []).concat(cm.files_v2 || []).forEach(function (f) {
              var fn = f.file_name || f.name || 'file';
              var furl = f.download_url || f.preview_url || f.thumbnail_url || f.url || '';
              if (furl && furl.charAt(0) === '/') furl = location.origin + furl;
              var fitem = { name: fn, kind: classify(furl, fn, f.file_type || f.mime_type || ''), mimeType: f.file_type || f.mime_type || undefined, sizeBytes: f.file_size || undefined, url: furl || undefined, messageIndex: cMsgs.length };
              mAtts.push(fitem);
              cAllAtts.push(fitem);
            });
            if (bodyText || mAtts.length) {
              cMsgs.push({ role: role, text: bodyText, attachments: mAtts.length ? mAtts : undefined });
            }
          }
          for (var fi = 0; fi < cAllAtts.length; fi++) {
            var fa = cAllAtts[fi];
            if (fa.url && /^https:\/\//i.test(fa.url)) {
              box.textContent = 'Downloading file ' + (fi + 1) + '/' + cAllAtts.length;
              try {
                var fResp = await fetch(fa.url, { credentials: 'include' });
                if (fResp.ok) {
                  var fBlob = await fResp.blob();
                  if (fBlob.size > 0 && fBlob.size <= 15 * 1024 * 1024) {
                    fa.mimeType = fBlob.type || fa.mimeType;
                    fa.sizeBytes = fBlob.size;
                    triggerDownload(fBlob, (fi + 1) + '-' + (fa.name || 'file').replace(/[^a-zA-Z0-9._-]+/g, '_'));
                    await new Promise(function (r) { setTimeout(r, 250); });
                  }
                }
              } catch (e) {}
            }
          }
          box.remove();
          triggerDownload(new Blob([JSON.stringify({ platform: 'Claude', title: conv.name || document.title, url: location.href, messages: cMsgs, attachments: cAllAtts }, null, 2)], { type: 'application/json;charset=utf-8' }), 'chat-claude.json');
          return;
        }
      }
    } catch (e) {}
  }

  var find = function () {
    var sel = site ? site[0] : '[data-message-author-role], article[role="article"], [data-testid*="message"]';
    return Array.from(document.querySelectorAll(sel)).filter(function (n) {
      return !n.parentElement || !n.parentElement.closest(sel);
    });
  };
  var scroller = function () {
    var el = find()[0];
    for (el = el && el.parentElement; el && el !== document.body; el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
    }
    var best = document.scrollingElement;
    var size = best.scrollHeight - best.clientHeight;
    document.querySelectorAll('main, main *, div').forEach(function (d) {
      var s = d.scrollHeight - d.clientHeight;
      if (s > size && /auto|scroll/.test(getComputedStyle(d).overflowY)) { best = d; size = s; }
    });
    return best;
  };
  var list = [];
  var ids = {};
  var collect = function () {
    var nodes = find();
    var snap = nodes.length ? nodes.map(function (n) {
      var isUser = site && site[1] ? n.matches(site[1]) : (n.getAttribute('data-message-author-role') === 'user');
      var role = isUser ? 'user' : 'assistant';
      if (site && site[0].indexOf('article[data-perf-row') >= 0) {
        role = n.getAttribute('data-perf-row') === 'human' ? 'user' : 'assistant';
      }
      var tag = n.closest('[data-message-id], [data-of]');
      var id = tag && (tag.getAttribute('data-message-id') || tag.getAttribute('data-of'));
      var body = cleanText(n);
      var atts = extractAtts(n);
      return (body || atts.length) ? { id: id, role: role, text: body, attachments: atts } : null;
    }).filter(Boolean) : [{ role: 'transcript', text: (document.querySelector('main') || document.body).innerText.trim(), attachments: extractAtts(document.querySelector('main') || document.body) }];
    var fresh = snap.filter(function (m) {
      if (!m.id) return true;
      if (!ids[m.id]) return true;
      if (m.text.length > ids[m.id].text.length) ids[m.id].text = m.text;
      if (m.attachments.length > ids[m.id].attachments.length) ids[m.id].attachments = m.attachments;
      return false;
    });
    var k = Math.min(list.length, fresh.length);
    while (k > 0 && !fresh.slice(0, k).every(function (m, i) { return m.text === list[list.length - k + i].text; })) k--;
    fresh.slice(k).forEach(function (m) {
      list.push(m);
      if (m.id) ids[m.id] = m;
    });
  };
  var el = scroller();
  var height = -1;
  for (var i = 0; i < 60 && (el.scrollHeight !== height || el.scrollTop > 0); i++) {
    height = el.scrollHeight;
    el.scrollTop = 0;
    box.textContent = 'Loading older messages...';
    await wait();
  }
  var done = false;
  for (var step = 0; step < 1500 && !done; step++) {
    collect();
    box.textContent = 'Collecting: ' + list.length + ' messages';
    var before = el.scrollTop;
    el.scrollTop = before + Math.max(200, el.clientHeight * 0.7);
    await wait();
    done = el.scrollTop <= before + 1;
  }
  collect();
  var allAtts = [];
  var seenUrl = {};
  for (var mi = 0; mi < list.length; mi++) {
    var msgAtts = list[mi].attachments || [];
    for (var ai = 0; ai < msgAtts.length; ai++) {
      var att = msgAtts[ai];
      if (!seenUrl[att.url]) {
        seenUrl[att.url] = 1;
        att.messageIndex = mi;
        allAtts.push(att);
      }
    }
  }
  for (var j = 0; j < allAtts.length; j++) {
    var aItem = allAtts[j];
    if (/^data:image\//i.test(aItem.url)) continue;
    box.textContent = 'Reading attachment ' + (j + 1) + '/' + allAtts.length;
    try {
      var resp = await fetch(aItem.url, { credentials: 'include' });
      if (resp.ok) {
        var blob = await resp.blob();
        if (blob.size > 0 && blob.size <= 10 * 1024 * 1024) {
          aItem.mimeType = blob.type || aItem.mimeType;
          aItem.sizeBytes = blob.size;
          triggerDownload(blob, (j + 1) + '-' + (aItem.name || 'file').replace(/[^a-zA-Z0-9._-]+/g, '_'));
          await new Promise(function (r) { setTimeout(r, 250); });
        }
      }
    } catch (e) {}
  }
  box.remove();
  triggerDownload(new Blob([JSON.stringify({ platform: host, title: document.title, url: location.href, messages: list.map(function (m) { return { role: m.role, text: m.text, attachments: m.attachments }; }), attachments: allAtts }, null, 2)], { type: 'application/json;charset=utf-8' }), 'chat-' + host + '.json');
}`;

export function getSaveChatConsoleScript(): string {
  return `(${SAVE_CHAT_SCRIPT})();`;
}

export function getSaveChatBookmarkletCode(): string {
  return `javascript:void(${encodeURIComponent(`(${SAVE_CHAT_SCRIPT})()`)})`;
}

export function buildSaveChatGuideHtml(): string {
  const safeCode = getSaveChatBookmarkletCode().replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Save chat + files bookmark — TextVault</title>
<style>
:root { color-scheme: light dark; }
body { font: 15px/1.55 system-ui, sans-serif; max-width: 680px; margin: 24px auto; padding: 0 18px; }
a, button { font: inherit; padding: 8px 14px; margin-right: 8px; cursor: pointer; }
.note { font-size: 13px; padding: 10px 12px; border-radius: 6px; border: 1px solid rgba(128,128,128,0.35); margin: 14px 0; }
</style>
</head>
<body>
<h1>Save chat + files bookmark</h1>
<p>Runs locally inside your own logged-in chat tab — nothing is sent to any server.</p>
<div class="note">Drag <b>Save chat + files</b> to your bookmarks bar, or copy the code below and save it as a bookmark URL.</div>
<p><a href="${safeCode}">Save chat + files</a></p>
<ol>
<li>Open your original <b>logged-in</b> chat in the browser.</li>
<li>Click the bookmark and keep the tab open until the download completes.</li>
<li>In TextVault's <b>Import chat</b> panel, click <b>Import saved file</b> to load the exported <code>.json</code> file.</li>
</ol>
</body>
</html>`;
}
