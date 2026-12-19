/** Parser and exporter for AI video / image generation briefs (never treated as video binary files). */

export interface BriefScene {
  index: number;
  title: string;
  timing: string;
  startSec: number;
  endSec: number;
  visual: string;
  camera: string;
  hook: string;
  lighting: string;
  sound: string;
  narration: string;
  prompt: string;
}

export interface GenerationBrief {
  kind: 'video-brief' | 'image-brief';
  title: string;
  summary: string;
  aspectRatio: string;
  duration: string;
  style: string;
  mainPrompt: string;
  negativePrompt: string;
  scenes: BriefScene[];
  raw: Record<string, unknown>;
}

const BRIEF_KEYS = [
  'video_prompt',
  'videoPrompt',
  'image_prompt',
  'imagePrompt',
  'negative_prompt',
  'negativePrompt',
  'aspect_ratio',
  'aspectRatio',
  'scenes',
  'storyboard',
  'shots',
  'camera_movement',
  'lighting',
];

function isRec(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(obj: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number') return String(v);
  }
  return '';
}

function formatSrtTime(totalSec: number): string {
  const s = Math.max(0, totalSec);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  const p = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${p(hrs)}:${p(mins)}:${p(secs)},${p(ms, 3)}`;
}

function parseTimingRange(raw: string, fallbackStart: number, fallbackDur = 4): { start: number; end: number; label: string } {
  const cleaned = raw.trim();
  // Match "0:00-0:04" or "00:00 - 00:05" or "0-4s"
  const mmss = cleaned.match(/(\d+):(\d{2})(?:\.\d+)?\s*(?:-|–|to)\s*(\d+):(\d{2})(?:\.\d+)?/i);
  if (mmss) {
    const start = Number(mmss[1]) * 60 + Number(mmss[2]);
    const end = Number(mmss[3]) * 60 + Number(mmss[4]);
    return { start, end: end > start ? end : start + fallbackDur, label: cleaned };
  }
  const secRange = cleaned.match(/(\d+(?:\.\d+)?)\s*s?\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)\s*s?/i);
  if (secRange) {
    const start = Number(secRange[1]);
    const end = Number(secRange[2]);
    return { start, end: end > start ? end : start + fallbackDur, label: cleaned };
  }
  const singleDur = cleaned.match(/(\d+(?:\.\d+)?)\s*s/i);
  const dur = singleDur ? Number(singleDur[1]) : fallbackDur;
  return {
    start: fallbackStart,
    end: fallbackStart + dur,
    label: cleaned || `${fallbackStart}s–${fallbackStart + dur}s`,
  };
}

/** Detect whether a parsed JSON value is an AI video/image generation brief rather than a binary payload. */
export function detectGenerationBrief(parsed: unknown): GenerationBrief | null {
  if (!isRec(parsed)) return null;

  // Reject genuine TextVault packages
  if (isRec(parsed.header) && parsed.header.format === 'textvault-package') return null;

  const keys = Object.keys(parsed);
  const matchedKeys = keys.filter((k) => BRIEF_KEYS.includes(k));
  const hasScenesArr =
    Array.isArray(parsed.scenes) || Array.isArray(parsed.storyboard) || Array.isArray(parsed.shots);
  const hasPrompt = Boolean(str(parsed, ['video_prompt', 'videoPrompt', 'image_prompt', 'imagePrompt', 'prompt']));

  // Require clear brief signal (avoid matching generic `{ title, name }` JSON)
  if (!hasScenesArr && matchedKeys.length < 2 && !(hasPrompt && (parsed.aspect_ratio || parsed.aspectRatio || parsed.negative_prompt || parsed.negativePrompt))) {
    return null;
  }

  // If the JSON literally contains binary media bytes, let binary extractor win unless scenes array is present
  const hasBinaryMedia = ['b64_json', 'base64', 'inline_data', 'inlineData'].some((k) => k in parsed);
  if (hasBinaryMedia && !hasScenesArr) return null;

  const rawScenes = (Array.isArray(parsed.scenes)
    ? parsed.scenes
    : Array.isArray(parsed.storyboard)
      ? parsed.storyboard
      : Array.isArray(parsed.shots)
        ? parsed.shots
        : []) as unknown[];

  let cursor = 0;
  const scenes: BriefScene[] = rawScenes
    .filter((item): item is Record<string, unknown> => isRec(item))
    .map((sc, idx) => {
      const timingRaw = str(sc, ['timing', 'time', 'timestamp', 'duration', 'range', 'timecode']);
      const { start, end, label } = parseTimingRange(timingRaw, cursor, 4);
      cursor = end;
      return {
        index: idx + 1,
        title: str(sc, ['title', 'name', 'scene', 'label']) || `Scene ${idx + 1}`,
        timing: label,
        startSec: start,
        endSec: end,
        visual: str(sc, ['visual', 'description', 'action', 'content', 'shot', 'scene_description']),
        camera: str(sc, ['camera', 'camera_movement', 'lens', 'angle', 'framing']),
        hook: str(sc, ['hook', 'emotion', 'beat', 'focus', 'transition']),
        lighting: str(sc, ['lighting', 'light', 'mood', 'color', 'palette']),
        sound: str(sc, ['sound', 'audio', 'sfx', 'music', 'sound_design']),
        narration: str(sc, ['narration', 'voiceover', 'vo', 'dialogue', 'script', 'caption', 'text']),
        prompt: str(sc, ['prompt', 'video_prompt', 'image_prompt']),
      };
    });

  const mainPrompt = str(parsed, ['video_prompt', 'videoPrompt', 'image_prompt', 'imagePrompt', 'prompt', 'master_prompt']);
  const isVideo =
    hasScenesArr ||
    Boolean(str(parsed, ['video_prompt', 'videoPrompt', 'duration', 'fps', 'camera_movement']));

  return {
    kind: isVideo ? 'video-brief' : 'image-brief',
    title: str(parsed, ['title', 'name', 'project', 'concept']) || (isVideo ? 'AI Video Brief' : 'AI Image Brief'),
    summary: str(parsed, ['summary', 'synopsis', 'concept', 'logline', 'description']),
    aspectRatio: str(parsed, ['aspect_ratio', 'aspectRatio', 'ratio']),
    duration: str(parsed, ['duration', 'length', 'total_duration']),
    style: str(parsed, ['style', 'visual_style', 'aesthetic', 'look']),
    mainPrompt,
    negativePrompt: str(parsed, ['negative_prompt', 'negativePrompt', 'avoid']),
    scenes,
    raw: parsed,
  };
}

export function briefToSceneText(scene: BriefScene): string {
  const lines: string[] = [`Scene ${scene.index}: ${scene.title} (${scene.timing})`];
  if (scene.visual) lines.push(`Visual: ${scene.visual}`);
  if (scene.camera) lines.push(`Camera: ${scene.camera}`);
  if (scene.hook) lines.push(`Hook: ${scene.hook}`);
  if (scene.lighting) lines.push(`Lighting: ${scene.lighting}`);
  if (scene.sound) lines.push(`Sound: ${scene.sound}`);
  if (scene.narration) lines.push(`Narration: ${scene.narration}`);
  if (scene.prompt) lines.push(`Prompt: ${scene.prompt}`);
  return lines.join('\n');
}

export function briefToMarkdown(brief: GenerationBrief): string {
  const out: string[] = [
    `# ${brief.title}`,
    '',
    `> **Note:** This is a generation brief, not a video file.`,
    '',
  ];
  const meta: string[] = [];
  if (brief.aspectRatio) meta.push(`- **Aspect ratio:** ${brief.aspectRatio}`);
  if (brief.duration) meta.push(`- **Duration:** ${brief.duration}`);
  if (brief.style) meta.push(`- **Style:** ${brief.style}`);
  if (meta.length) out.push(...meta, '');
  if (brief.summary) out.push('## Summary', '', brief.summary, '');
  if (brief.mainPrompt) out.push('## Master prompt', '', brief.mainPrompt, '');
  if (brief.negativePrompt) out.push('## Negative prompt', '', brief.negativePrompt, '');
  if (brief.scenes.length) {
    out.push('## Storyboard', '');
    for (const sc of brief.scenes) {
      out.push(`### Scene ${sc.index}: ${sc.title} (${sc.timing})`);
      if (sc.visual) out.push(`- **Visual:** ${sc.visual}`);
      if (sc.camera) out.push(`- **Camera:** ${sc.camera}`);
      if (sc.hook) out.push(`- **Hook:** ${sc.hook}`);
      if (sc.lighting) out.push(`- **Lighting:** ${sc.lighting}`);
      if (sc.sound) out.push(`- **Sound:** ${sc.sound}`);
      if (sc.narration) out.push(`- **Narration:** ${sc.narration}`);
      if (sc.prompt) out.push(`- **Prompt:** ${sc.prompt}`);
      out.push('');
    }
  }
  return out.join('\n').trim() + '\n';
}

export function briefToSrt(brief: GenerationBrief): string {
  const items = brief.scenes.length
    ? brief.scenes
    : [
        {
          index: 1,
          title: brief.title,
          timing: '0s–5s',
          startSec: 0,
          endSec: 5,
          visual: brief.mainPrompt || brief.summary,
          camera: '',
          hook: '',
          lighting: '',
          sound: '',
          narration: brief.mainPrompt || brief.summary || brief.title,
          prompt: '',
        },
      ];
  return (
    items
      .map((sc, i) => {
        const caption = sc.narration || sc.hook || sc.visual || sc.prompt || sc.title;
        return `${i + 1}\n${formatSrtTime(sc.startSec)} --> ${formatSrtTime(sc.endSec)}\n${caption}`;
      })
      .join('\n\n') + '\n'
  );
}

export function briefToJson(brief: GenerationBrief): string {
  return JSON.stringify(brief.raw, null, 2);
}

function wrapText(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > maxChars) {
      if (line) lines.push(line);
      line = w;
    } else {
      line = (line + ' ' + w).trim();
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Generate a clean storyboard PDF dynamically importing pdf-lib so initial bundle stays small. */
export async function briefToPdfBytes(brief: GenerationBrief): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const pageW = 612;
  const pageH = 792;
  const margin = 48;
  let page = doc.addPage([pageW, pageH]);
  let y = pageH - margin;

  const ensureSpace = (needed: number) => {
    if (y - needed < margin) {
      page = doc.addPage([pageW, pageH]);
      y = pageH - margin;
    }
  };

  const drawTextLine = (txt: string, size: number, isBold = false, color = rgb(0.1, 0.1, 0.12)) => {
    // Sanitize to WinAnsi-safe ASCII subset to prevent pdf-lib encoding errors on emojis
    const safe = txt.replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');
    ensureSpace(size + 6);
    page.drawText(safe, { x: margin, y, size, font: isBold ? bold : font, color });
    y -= size + 5;
  };

  drawTextLine(brief.title, 18, true);
  drawTextLine('Note: This document is a generation brief storyboard, not a video file.', 9, false, rgb(0.55, 0.35, 0.05));
  y -= 6;
  const metaParts = [
    brief.aspectRatio ? `Aspect: ${brief.aspectRatio}` : '',
    brief.duration ? `Duration: ${brief.duration}` : '',
    brief.style ? `Style: ${brief.style}` : '',
  ].filter(Boolean);
  if (metaParts.length) drawTextLine(metaParts.join('  |  '), 10, false, rgb(0.35, 0.38, 0.42));

  if (brief.mainPrompt) {
    y -= 6;
    drawTextLine('Master Prompt', 11, true);
    for (const ln of wrapText(brief.mainPrompt, 86)) drawTextLine(ln, 9.5);
  }
  if (brief.negativePrompt) {
    y -= 4;
    drawTextLine('Negative Prompt', 11, true);
    for (const ln of wrapText(brief.negativePrompt, 86)) drawTextLine(ln, 9.5, false, rgb(0.4, 0.4, 0.45));
  }

  for (const sc of brief.scenes) {
    y -= 10;
    ensureSpace(64);
    drawTextLine(`Scene ${sc.index}: ${sc.title}  (${sc.timing})`, 11.5, true, rgb(0.12, 0.25, 0.55));
    const fields: Array<[string, string]> = [
      ['Visual', sc.visual],
      ['Camera', sc.camera],
      ['Hook', sc.hook],
      ['Lighting', sc.lighting],
      ['Sound', sc.sound],
      ['Narration', sc.narration],
      ['Prompt', sc.prompt],
    ];
    for (const [lbl, val] of fields) {
      if (!val) continue;
      for (const ln of wrapText(`${lbl}: ${val}`, 86)) drawTextLine(ln, 9.5);
    }
  }

  return doc.save();
}
