/** Detector and exporter for Python / notebook AI video-generation scripts (e.g. Stable Video Diffusion, diffusers, moviepy, imageio). */

import { isSafeHttpUrl } from './bytes';

export interface VideoScriptInfo {
  language: 'python';
  modelId?: string;
  outputFilename: string;
  fps?: number;
  numFrames?: number;
  durationSec?: number;
  resolution?: { width: number; height: number };
  imageUrls: string[];
  pipCommands: string[];
  libraries: string[];
  hasColabMagic: boolean;
  hasGpuRequirement: boolean;
  summary: string;
  rawScript: string;
}

const VIDEO_SCRIPT_SIGNALS = [
  'StableVideoDiffusionPipeline',
  'DiffusionPipeline',
  'AnimateDiffPipeline',
  'CogVideoXPipeline',
  'LTXPipeline',
  'export_to_video',
  'write_videofile',
  'cv2.VideoWriter',
  'imageio[ffmpeg]',
  'imageio.get_writer',
  'imageio.mimsave',
  'moviepy',
  'ffmpeg-python',
  'TextToVideoSDPipeline',
  'I2VGenXLPipeline',
  'WanPipeline',
];

const KNOWN_LIBS = [
  'torch',
  'diffusers',
  'transformers',
  'accelerate',
  'safetensors',
  'imageio',
  'moviepy',
  'cv2',
  'PIL',
  'manim',
  'ffmpeg',
  'xformers',
];

/** Detect whether pasted text is a Python / Colab script that generates a video rather than an actual video binary. */
export function detectVideoScript(rawInput: string): VideoScriptInfo | null {
  const text = rawInput.replace(/^\uFEFF/, '').trim();
  if (!text || text.length < 24 || text.length > 500_000) return null;

  // Ignore TextVault archives and JSON objects
  if (text.startsWith('{') || text.startsWith('[') || text.includes('===== TEXTVAULT PACKAGE BEGIN =====')) {
    return null;
  }

  const hasPythonSyntax =
    /(?:^|\n)\s*(?:import|from)\s+[A-Za-z_][\w.]*\s*(?:import|$)/m.test(text) ||
    /(?:^|\n)\s*!pip\s+install/i.test(text);
  if (!hasPythonSyntax) return null;

  const matchedSignal = VIDEO_SCRIPT_SIGNALS.some((sig) => text.includes(sig));
  const hasMp4Output = /\.(?:mp4|webm|mov|avi|mkv)\b/i.test(text);
  const hasVideoCall =
    /\b(?:export_to_video|write_videofile|VideoWriter|mimsave|get_writer|ffmpeg)\b/i.test(text) ||
    (hasMp4Output && /\b(?:frames|fps|video|movie|clip|pipe)\b/i.test(text));

  if (!matchedSignal && !hasVideoCall) return null;

  const pipCommands: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^!?pip3?\s+install\b/i.test(trimmed)) {
      pipCommands.push(trimmed.startsWith('!') ? trimmed : `!${trimmed}`);
    }
  }

  const libraries = KNOWN_LIBS.filter((lib) => new RegExp(`\\b${lib}\\b`, 'i').test(text));

  // Model ID from from_pretrained("...")
  const modelMatch = text.match(/from_pretrained\s*\(\s*['"]([^'"]+)['"]/);
  const modelId = modelMatch?.[1];

  // Output filename (e.g. export_to_video(frames, "viral_instagram_video.mp4", ...))
  const outMatch =
    text.match(/(?:export_to_video|write_videofile|VideoWriter|mimsave|get_writer)\s*\([^)]*?['"]([^'"]+\.(?:mp4|webm|mov|avi|mkv))['"]/is) ||
    text.match(/['"]([A-Za-z0-9_.\-/]+\.(?:mp4|webm|mov|avi|mkv))['"]/i);
  const outputFilename = outMatch?.[1]?.split('/').pop() || 'generated_video.mp4';

  // FPS
  const fpsMatch = text.match(/\bfps\s*=\s*(\d+(?:\.\d+)?)/i);
  const fps = fpsMatch ? Number(fpsMatch[1]) : undefined;

  // Frame count
  const framesMatch = text.match(/\bnum_frames\s*=\s*(\d+)/i);
  const numFrames = framesMatch ? Number(framesMatch[1]) : undefined;

  const durationSec =
    fps && numFrames && fps > 0 && numFrames > 0
      ? Math.round((numFrames / fps) * 10) / 10
      : undefined;

  // Resolution from resize((W, H)) or width=..., height=...
  let resolution: { width: number; height: number } | undefined;
  const resizeMatch = text.match(/resize\s*\(\s*\(\s*(\d{2,5})\s*,\s*(\d{2,5})\s*\)\s*\)/);
  if (resizeMatch) {
    resolution = { width: Number(resizeMatch[1]), height: Number(resizeMatch[2]) };
  } else {
    const wMatch = text.match(/\bwidth\s*=\s*(\d{2,5})\b/i);
    const hMatch = text.match(/\bheight\s*=\s*(\d{2,5})\b/i);
    if (wMatch && hMatch) {
      resolution = { width: Number(wMatch[1]), height: Number(hMatch[1]) };
    }
  }

  // Starting image URLs (safe http/https only)
  const urlCandidates = text.match(/https?:\/\/[^\s'"<>)]+/g) || [];
  const imageUrls: string[] = [];
  for (const rawUrl of urlCandidates) {
    if (!isSafeHttpUrl(rawUrl)) continue;
    if (!imageUrls.includes(rawUrl)) imageUrls.push(rawUrl);
  }

  const hasColabMagic = /(?:^|\n)\s*!(?:pip|apt|git|wget|curl|ffmpeg)\b/im.test(text);
  const hasGpuRequirement = /\b(?:torch\.float16|cuda|enable_model_cpu_offload|StableVideoDiffusionPipeline|diffusers|to\(['"]cuda['"]\))/i.test(text);

  const parts: string[] = [];
  if (modelId) parts.push(modelId.split('/').pop() || modelId);
  if (resolution) parts.push(`${resolution.width}×${resolution.height}`);
  if (numFrames) parts.push(`${numFrames} frames`);
  if (fps) parts.push(`${fps} fps`);
  if (durationSec) parts.push(`~${durationSec}s`);

  return {
    language: 'python',
    modelId,
    outputFilename,
    fps,
    numFrames,
    durationSec,
    resolution,
    imageUrls: imageUrls.slice(0, 6),
    pipCommands,
    libraries,
    hasColabMagic,
    hasGpuRequirement,
    summary: parts.length > 0 ? parts.join(' · ') : `Python script targeting ${outputFilename}`,
    rawScript: text,
  };
}

/** Produce a clean standard Python (.py) script with Colab magic lines commented out. */
export function buildCleanPythonScript(rawScript: string): string {
  const lines = rawScript.replace(/\r\n/g, '\n').split('\n');
  const cleaned = lines.map((line) => {
    const trimmed = line.trimStart();
    if (trimmed.startsWith('!')) {
      return `# Run in terminal first: ${trimmed.slice(1)}`;
    }
    return line;
  });
  return cleaned.join('\n').trim() + '\n';
}

function toNotebookLines(content: string): string[] {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  return lines.map((line, i) => (i < lines.length - 1 ? `${line}\n` : line));
}

/** Generate a valid GPU-ready Jupyter / Google Colab notebook (.ipynb) from the pasted video script. */
export function buildColabNotebook(info: VideoScriptInfo): string {
  const lines = info.rawScript.replace(/\r\n/g, '\n').split('\n');
  const bodyLines = lines.filter((line) => !/^\s*!?pip3?\s+install\b/i.test(line));
  // Trim redundant leading comment if it only introduced pip installs
  while (bodyLines.length > 0 && bodyLines[0].trim() === '') bodyLines.shift();

  const cells: Array<Record<string, unknown>> = [
    {
      cell_type: 'markdown',
      metadata: {},
      source: toNotebookLines(
        [
          `# Generate ${info.outputFilename}`,
          '',
          info.hasGpuRequirement
            ? '1. In Google Colab, select **Runtime → Change runtime type → T4 GPU** (or better).'
            : '1. Open this notebook in Google Colab or Jupyter.',
          '2. Run each cell below in order (`Shift + Enter`).',
          `3. The final cell automatically downloads **${info.outputFilename}**.`,
          '',
          info.modelId ? `Model: \`${info.modelId}\`` : '',
        ]
          .filter((l) => l !== '')
          .join('\n'),
      ),
    },
  ];

  if (info.pipCommands.length > 0) {
    cells.push({
      cell_type: 'code',
      execution_count: null,
      metadata: {},
      outputs: [],
      source: toNotebookLines(info.pipCommands.join('\n')),
    });
  }

  cells.push({
    cell_type: 'code',
    execution_count: null,
    metadata: {},
    outputs: [],
    source: toNotebookLines(bodyLines.join('\n').trim()),
  });

  cells.push({
    cell_type: 'code',
    execution_count: null,
    metadata: {},
    outputs: [],
    source: toNotebookLines(
      [
        `# Download ${info.outputFilename} automatically in Google Colab`,
        'try:',
        '    from google.colab import files',
        `    files.download("${info.outputFilename}")`,
        'except ImportError:',
        `    print("Saved locally as ${info.outputFilename}")`,
      ].join('\n'),
    ),
  });

  const notebook = {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {
      colab: {
        name: `${info.outputFilename.replace(/\.[^.]+$/, '')}.ipynb`,
        provenance: [],
        gpuType: info.hasGpuRequirement ? 'T4' : undefined,
      },
      kernelspec: {
        name: 'python3',
        display_name: 'Python 3',
      },
      language_info: {
        name: 'python',
      },
      ...(info.hasGpuRequirement ? { accelerator: 'GPU' } : {}),
    },
    cells,
  };

  return JSON.stringify(notebook, null, 2);
}
