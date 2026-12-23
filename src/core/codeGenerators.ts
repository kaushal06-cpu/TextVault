import { bytesToBase64 } from './bytes';

export type CodeFormatGroup = 'web' | 'language' | 'data' | 'shell' | 'raw';

export interface CodeSourceInput {
  name: string;
  mime: string;
  bytes: Uint8Array;
  b64?: string;
}

export interface CodeGeneratorSpec {
  id: string;
  label: string;
  ext: string;
  mime: string;
  group: CodeFormatGroup;
  description: string;
  /** Optional soft byte cap for hex-heavy generators to avoid freezing the tab. */
  maxBytes?: number;
  generate: (src: ResolvedSource) => string;
}

interface ResolvedSource {
  name: string;
  safeIdent: string;
  mime: string;
  bytes: Uint8Array;
  b64: string;
  dataUrl: string;
  size: number;
}

export const CODE_GROUP_LABELS: Record<CodeFormatGroup, string> = {
  web: 'Web & UI',
  language: 'Languages',
  data: 'Data & Config',
  shell: 'Shell & DB',
  raw: 'Raw Encoding',
};

const q = JSON.stringify;

function escapeAttr(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeSingleQuote(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function wrapLines(s: string, width = 76): string {
  if (s.length <= width) return s;
  const parts: string[] = [];
  for (let i = 0; i < s.length; i += width) {
    parts.push(s.slice(i, i + width));
  }
  return parts.join('\n');
}

function bytesToHex(bytes: Uint8Array, prefix = '', sep = ''): string {
  const out = new Array<string>(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    out[i] = prefix + bytes[i].toString(16).padStart(2, '0');
  }
  return out.join(sep);
}

function formatHexDump(bytes: Uint8Array, maxPreviewBytes = 4096): string {
  const limit = Math.min(bytes.length, maxPreviewBytes);
  const lines: string[] = [];
  for (let i = 0; i < limit; i += 16) {
    const slice = bytes.subarray(i, Math.min(i + 16, limit));
    const offset = i.toString(16).padStart(8, '0');
    const hexParts = Array.from(slice, (b) => b.toString(16).padStart(2, '0')).join(' ').padEnd(47, ' ');
    const ascii = Array.from(slice, (b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.')).join('');
    lines.push(`${offset}  ${hexParts}  |${ascii}|`);
  }
  if (bytes.length > maxPreviewBytes) {
    lines.push(`... (${(bytes.length - maxPreviewBytes).toLocaleString()} more bytes omitted from dump preview)`);
  }
  return lines.join('\n');
}

function mediaHtmlTag(s: ResolvedSource): string {
  const safeName = escapeAttr(s.name);
  if (s.mime === 'image/svg+xml' || s.name.toLowerCase().endsWith('.svg')) {
    return `<img src="${s.dataUrl}" alt="${safeName}" style="max-width:100%;height:auto;display:block;margin:0 auto" />`;
  }
  if (s.mime.startsWith('image/')) {
    return `<img src="${s.dataUrl}" alt="${safeName}" style="max-width:100%;height:auto;display:block;margin:0 auto" />`;
  }
  if (s.mime.startsWith('video/')) {
    return `<video controls playsinline preload="metadata" src="${s.dataUrl}" style="max-width:100%;max-height:80vh;display:block;margin:0 auto"></video>`;
  }
  if (s.mime.startsWith('audio/')) {
    return `<audio controls src="${s.dataUrl}" style="width:100%;max-width:520px"></audio>`;
  }
  if (s.mime === 'application/pdf') {
    return `<iframe src="${s.dataUrl}" title="${safeName}" style="width:100%;height:90vh;border:0"></iframe>`;
  }
  return `<a href="${s.dataUrl}" download="${safeName}">Download ${safeName}</a>`;
}

export const CODE_GENERATORS: CodeGeneratorSpec[] = [
  // Web & UI
  {
    id: 'html-page',
    label: 'HTML Page (Standalone)',
    ext: 'html',
    mime: 'text/html',
    group: 'web',
    description: 'Complete self-contained HTML5 page with inline Base64 asset.',
    generate: (s) =>
      `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width,initial-scale=1">\n  <title>${escapeAttr(s.name)}</title>\n  <style>body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;box-sizing:border-box;font-family:system-ui,sans-serif;background:#f7f7f5;color:#151618}</style>\n</head>\n<body>\n  ${mediaHtmlTag(s)}\n</body>\n</html>\n`,
  },
  {
    id: 'html-snippet',
    label: 'HTML Tag Snippet',
    ext: 'html',
    mime: 'text/html',
    group: 'web',
    description: 'Drop-in <img>, <video>, <audio>, or download <a> tag.',
    generate: (s) => `${mediaHtmlTag(s)}\n`,
  },
  {
    id: 'css-bg',
    label: 'CSS Background',
    ext: 'css',
    mime: 'text/css',
    group: 'web',
    description: 'CSS class embedding the file via url("data:...").',
    generate: (s) =>
      `.${s.safeIdent} {\n  background-image: url("${s.dataUrl}");\n  background-position: center;\n  background-size: contain;\n  background-repeat: no-repeat;\n}\n`,
  },
  {
    id: 'react-tsx',
    label: 'React Component (TSX)',
    ext: 'tsx',
    mime: 'text/tsx',
    group: 'web',
    description: 'Typed React component rendering the embedded asset.',
    generate: (s) => {
      const jsx = s.mime.startsWith('image/')
        ? `<img src={ASSET_URL} alt={${q(s.name)}} className={className} style={{ maxWidth: '100%', height: 'auto' }} />`
        : s.mime.startsWith('video/')
          ? `<video controls playsInline src={ASSET_URL} className={className} style={{ maxWidth: '100%' }} />`
          : s.mime.startsWith('audio/')
            ? `<audio controls src={ASSET_URL} className={className} />`
            : `<a href={ASSET_URL} download={${q(s.name)}} className={className}>Download ${escapeAttr(s.name)}</a>`;
      return `import React from 'react';\n\nconst ASSET_URL = ${q(s.dataUrl)};\n\nexport function EmbeddedAsset({ className }: { className?: string }) {\n  return ${jsx};\n}\n`;
    },
  },
  {
    id: 'vue-sfc',
    label: 'Vue 3 SFC',
    ext: 'vue',
    mime: 'text/plain',
    group: 'web',
    description: 'Single-file Vue component with script setup.',
    generate: (s) => {
      const el = s.mime.startsWith('image/')
        ? `<img :src="assetUrl" alt="${escapeAttr(s.name)}" style="max-width: 100%; height: auto" />`
        : s.mime.startsWith('video/')
          ? `<video controls playsinline :src="assetUrl" style="max-width: 100%" />`
          : s.mime.startsWith('audio/')
            ? `<audio controls :src="assetUrl" />`
            : `<a :href="assetUrl" download="${escapeAttr(s.name)}">Download ${escapeAttr(s.name)}</a>`;
      return `<script setup lang="ts">\nconst assetUrl = ${q(s.dataUrl)};\n</script>\n\n<template>\n  ${el}\n</template>\n`;
    },
  },
  {
    id: 'markdown-embed',
    label: 'Markdown Embed',
    ext: 'md',
    mime: 'text/markdown',
    group: 'web',
    description: 'Markdown image or link with inline Data URL.',
    generate: (s) => `${s.mime.startsWith('image/') ? '!' : ''}[${s.name}](${s.dataUrl})\n`,
  },
  {
    id: 'svg-embed',
    label: 'SVG Wrapper',
    ext: 'svg',
    mime: 'image/svg+xml',
    group: 'web',
    description: 'Wraps an image inside a standalone SVG container.',
    generate: (s) =>
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600" width="800" height="600">\n  <title>${escapeAttr(s.name)}</title>\n  <image href="${s.dataUrl}" width="800" height="600" preserveAspectRatio="xMidYMid meet" />\n</svg>\n`,
  },

  // Programming Languages
  {
    id: 'javascript',
    label: 'JavaScript (ESM)',
    ext: 'mjs',
    mime: 'text/javascript',
    group: 'language',
    description: 'Exports filename, MIME type, Base64, and decoded Uint8Array.',
    generate: (s) =>
      `export const fileName = ${q(s.name)};\nexport const mimeType = ${q(s.mime)};\nexport const sizeBytes = ${s.size};\nexport const base64 = ${q(s.b64)};\n\nexport function toBytes() {\n  const bin = atob(base64);\n  const out = new Uint8Array(bin.length);\n  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);\n  return out;\n}\n`,
  },
  {
    id: 'typescript',
    label: 'TypeScript',
    ext: 'ts',
    mime: 'text/typescript',
    group: 'language',
    description: 'Strongly typed module exporting Uint8Array decoder.',
    generate: (s) =>
      `export const fileName: string = ${q(s.name)};\nexport const mimeType: string = ${q(s.mime)};\nexport const sizeBytes: number = ${s.size};\nexport const base64: string = ${q(s.b64)};\n\nexport function toBytes(): Uint8Array {\n  const bin = atob(base64);\n  const out = new Uint8Array(bin.length);\n  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);\n  return out;\n}\n`,
  },
  {
    id: 'python',
    label: 'Python',
    ext: 'py',
    mime: 'text/x-python',
    group: 'language',
    description: 'Restores the exact original file with standard library base64.',
    generate: (s) =>
      `import base64\nfrom pathlib import Path\n\nFILENAME = ${q(s.name)}\nDATA_B64 = (\n${wrapLines(s.b64, 76).split('\n').map((l) => `    "${l}"`).join('\n')}\n)\n\nif __name__ == "__main__":\n    Path(FILENAME).write_bytes(base64.b64decode(DATA_B64))\n    print(f"Wrote {FILENAME}")\n`,
  },
  {
    id: 'go',
    label: 'Go',
    ext: 'go',
    mime: 'text/x-go',
    group: 'language',
    description: 'Standalone Go program writing decoded bytes to disk.',
    generate: (s) =>
      `package main\n\nimport (\n\t"encoding/base64"\n\t"os"\n)\n\nconst fileName = ${q(s.name)}\nconst dataB64 = ${q(s.b64)}\n\nfunc main() {\n\tb, err := base64.StdEncoding.DecodeString(dataB64)\n\tif err != nil {\n\t\tpanic(err)\n\t}\n\tif err := os.WriteFile(fileName, b, 0644); err != nil {\n\t\tpanic(err)\n\t}\n}\n`,
  },
  {
    id: 'rust',
    label: 'Rust (std only)',
    ext: 'rs',
    mime: 'text/x-rust',
    group: 'language',
    description: 'Embedded byte slice ready for std::fs::write.',
    maxBytes: 256 * 1024,
    generate: (s) =>
      `// ${s.name} (${s.size} bytes, ${s.mime})\npub const FILE_NAME: &str = ${q(s.name)};\npub const FILE_BYTES: &[u8] = &[\n  ${bytesToHex(s.bytes, '0x', ', ')}\n];\n`,
  },
  {
    id: 'java',
    label: 'Java',
    ext: 'java',
    mime: 'text/x-java-source',
    group: 'language',
    description: 'Decodes Base64 via java.util.Base64 and writes to disk.',
    generate: (s) =>
      `import java.nio.file.Files;\nimport java.nio.file.Path;\nimport java.util.Base64;\n\npublic class RestoreAsset {\n    private static final String FILE_NAME = ${q(s.name)};\n    private static final String DATA_B64 = ${q(s.b64)};\n\n    public static void main(String[] args) throws Exception {\n        byte[] bytes = Base64.getDecoder().decode(DATA_B64);\n        Files.write(Path.of(FILE_NAME), bytes);\n    }\n}\n`,
  },
  {
    id: 'csharp',
    label: 'C# (.NET)',
    ext: 'cs',
    mime: 'text/x-csharp',
    group: 'language',
    description: 'Restores the file using Convert.FromBase64String.',
    generate: (s) =>
      `using System;\nusing System.IO;\n\nclass RestoreAsset\n{\n    const string FileName = ${q(s.name)};\n    const string DataBase64 = ${q(s.b64)};\n\n    static void Main()\n    {\n        File.WriteAllBytes(FileName, Convert.FromBase64String(DataBase64));\n    }\n}\n`,
  },
  {
    id: 'php',
    label: 'PHP',
    ext: 'php',
    mime: 'text/x-php',
    group: 'language',
    description: 'Decodes Base64 and saves directly with file_put_contents.',
    generate: (s) =>
      `<?php\n$fileName = '${escapeSingleQuote(s.name)}';\n$data = '${s.b64}';\nfile_put_contents($fileName, base64_decode($data));\n`,
  },
  {
    id: 'ruby',
    label: 'Ruby',
    ext: 'rb',
    mime: 'text/x-ruby',
    group: 'language',
    description: 'Decodes Base64 using Ruby stdlib.',
    generate: (s) =>
      `require "base64"\n\nfilename = ${q(s.name)}\ndata = ${q(s.b64)}\nFile.binwrite(filename, Base64.decode64(data))\n`,
  },
  {
    id: 'dart',
    label: 'Dart / Flutter',
    ext: 'dart',
    mime: 'text/x-dart',
    group: 'language',
    description: 'Decodes Base64 to Uint8List or writes to File.',
    generate: (s) =>
      `import 'dart:convert';\nimport 'dart:io';\n\nconst fileName = '${escapeSingleQuote(s.name)}';\nconst dataB64 = '${s.b64}';\n\nvoid main() {\n  File(fileName).writeAsBytesSync(base64Decode(dataB64));\n}\n`,
  },
  {
    id: 'c-header',
    label: 'C Header (.h)',
    ext: 'h',
    mime: 'text/x-c',
    group: 'language',
    description: 'Static unsigned char byte array for embedded C/C++.',
    maxBytes: 256 * 1024,
    generate: (s) =>
      `#ifndef ${s.safeIdent.toUpperCase()}_H\n#define ${s.safeIdent.toUpperCase()}_H\n\n// ${s.name} (${s.mime})\nstatic const unsigned char ${s.safeIdent}_data[] = {${bytesToHex(s.bytes, '0x', ', ')}};\nstatic const unsigned long ${s.safeIdent}_size = ${s.size}UL;\n\n#endif\n`,
  },

  // Data & Config
  {
    id: 'json-asset',
    label: 'JSON Asset Object',
    ext: 'json',
    mime: 'application/json',
    group: 'data',
    description: 'Simple JSON object with name, mimeType, size, and base64.',
    generate: (s) =>
      JSON.stringify({ name: s.name, mimeType: s.mime, sizeBytes: s.size, encoding: 'base64', data: s.b64 }, null, 2),
  },
  {
    id: 'yaml-asset',
    label: 'YAML Asset',
    ext: 'yaml',
    mime: 'application/yaml',
    group: 'data',
    description: 'Clean YAML record with embedded Base64 data.',
    generate: (s) =>
      `name: ${q(s.name)}\nmimeType: ${q(s.mime)}\nsizeBytes: ${s.size}\nencoding: base64\ndata: ${q(s.b64)}\n`,
  },
  {
    id: 'xml-asset',
    label: 'XML Envelope',
    ext: 'xml',
    mime: 'application/xml',
    group: 'data',
    description: 'XML <file> element with Base64 body.',
    generate: (s) =>
      `<?xml version="1.0" encoding="UTF-8"?>\n<file name="${escapeAttr(s.name)}" type="${escapeAttr(s.mime)}" size="${s.size}" encoding="base64">${s.b64}</file>\n`,
  },
  {
    id: 'toml-asset',
    label: 'TOML Config',
    ext: 'toml',
    mime: 'application/toml',
    group: 'data',
    description: 'TOML metadata + Base64 payload.',
    generate: (s) =>
      `name = ${q(s.name)}\nmime_type = ${q(s.mime)}\nsize_bytes = ${s.size}\nencoding = "base64"\ndata = ${q(s.b64)}\n`,
  },
  {
    id: 'json-openai',
    label: 'OpenAI-style Data URL JSON',
    ext: 'json',
    mime: 'application/json',
    group: 'data',
    description: 'Interoperable JSON wrapper with image_url/file data URL.',
    generate: (s) =>
      JSON.stringify({ filename: s.name, mime_type: s.mime, data_url: s.dataUrl }, null, 2),
  },

  // Shell & Database
  {
    id: 'bash',
    label: 'Bash / POSIX Shell',
    ext: 'sh',
    mime: 'application/x-sh',
    group: 'shell',
    description: 'Self-extracting shell script using base64 -d.',
    generate: (s) =>
      `#!/bin/sh\nset -e\nbase64 -d > '${s.name.replace(/'/g, "'\\''")}' <<'EOF'\n${wrapLines(s.b64, 76)}\nEOF\necho "Restored ${s.name.replace(/'/g, "'\\''")}"\n`,
  },
  {
    id: 'powershell',
    label: 'PowerShell',
    ext: 'ps1',
    mime: 'text/plain',
    group: 'shell',
    description: 'Windows PowerShell one-liner writing exact bytes.',
    generate: (s) =>
      `$outPath = Join-Path $PWD ${q(s.name)}\n[IO.File]::WriteAllBytes($outPath, [Convert]::FromBase64String("${s.b64}"))\nWrite-Host "Restored $outPath"\n`,
  },
  {
    id: 'curl',
    label: 'cURL POST Snippet',
    ext: 'sh',
    mime: 'application/x-sh',
    group: 'shell',
    description: 'Ready-to-edit curl command posting Base64 JSON.',
    generate: (s) =>
      `curl -X POST https://api.example.com/upload \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify({ filename: s.name, mimeType: s.mime, data: s.b64 }).replace(/'/g, "'\\''")}'\n`,
  },
  {
    id: 'sql-blob',
    label: 'SQL (BLOB Hex)',
    ext: 'sql',
    mime: 'application/sql',
    group: 'shell',
    description: 'INSERT statement using SQL hex literal BLOB syntax.',
    maxBytes: 256 * 1024,
    generate: (s) =>
      `CREATE TABLE IF NOT EXISTS files (name TEXT, mime_type TEXT, size_bytes INTEGER, data BLOB);\nINSERT INTO files (name, mime_type, size_bytes, data)\nVALUES ('${s.name.replace(/'/g, "''")}', '${s.mime.replace(/'/g, "''")}', ${s.size}, X'${bytesToHex(s.bytes)}');\n`,
  },

  // Raw Encoding
  {
    id: 'data-url',
    label: 'Data URL (RFC 2397)',
    ext: 'txt',
    mime: 'text/plain',
    group: 'raw',
    description: 'data:<mime>;base64,... string accepted by browsers & Restore.',
    generate: (s) => s.dataUrl,
  },
  {
    id: 'base64-raw',
    label: 'Base64 (Single Line)',
    ext: 'b64',
    mime: 'text/plain',
    group: 'raw',
    description: 'Unwrapped raw Base64 string.',
    generate: (s) => s.b64,
  },
  {
    id: 'base64-pem',
    label: 'Base64 (76-col Wrapped)',
    ext: 'b64',
    mime: 'text/plain',
    group: 'raw',
    description: 'MIME/PEM-style 76-character wrapped Base64 lines.',
    generate: (s) => wrapLines(s.b64, 76),
  },
  {
    id: 'hex-string',
    label: 'Hex String (Continuous)',
    ext: 'hex',
    mime: 'text/plain',
    group: 'raw',
    description: 'Lowercase continuous hexadecimal encoding.',
    maxBytes: 512 * 1024,
    generate: (s) => bytesToHex(s.bytes),
  },
  {
    id: 'hex-dump',
    label: 'Hex Dump (Annotated)',
    ext: 'txt',
    mime: 'text/plain',
    group: 'raw',
    description: 'Offset + hex bytes + ASCII preview (first 4 KB).',
    generate: (s) => formatHexDump(s.bytes),
  },
];

export function getCodeGenerator(id: string): CodeGeneratorSpec | undefined {
  return CODE_GENERATORS.find((g) => g.id === id);
}

export function runCodeGenerator(
  id: string,
  input: CodeSourceInput,
): { code: string; spec: CodeGeneratorSpec; error?: string } {
  const spec = getCodeGenerator(id) || CODE_GENERATORS[0];
  if (spec.maxBytes && input.bytes.byteLength > spec.maxBytes) {
    return {
      code: '',
      spec,
      error: `${spec.label} is capped at ${Math.round(spec.maxBytes / 1024)} KB to keep your browser responsive. Choose a Base64-based format or lossless Package instead.`,
    };
  }
  const b64 = input.b64 ?? bytesToBase64(input.bytes);
  const safeName = input.name.replace(/[^\w.\- ]/g, '_') || 'asset.bin';
  const safeIdent = (safeName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_]+/g, '_').replace(/^(\d)/, '_$1') || 'asset').toLowerCase();
  const mime = input.mime || 'application/octet-stream';
  const resolved: ResolvedSource = {
    name: safeName,
    safeIdent,
    mime,
    bytes: input.bytes,
    b64,
    dataUrl: `data:${mime};base64,${b64}`,
    size: input.bytes.byteLength,
  };
  return { code: spec.generate(resolved), spec };
}
