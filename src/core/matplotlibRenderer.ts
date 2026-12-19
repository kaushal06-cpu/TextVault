/**
 * Safe, zero-eval Python matplotlib.pyplot / matplotlib.patches subset interpreter
 * that renders vector drawing scripts directly into crisp standalone SVG artwork.
 */

export interface MatplotlibRenderResult {
  svg: string;
  width: number;
  height: number;
  outputFilename: string;
  elementCount: number;
  skippedCount: number;
  rawScript: string;
}

const MAX_STEPS = 8_000;
const MAX_LOOP_ITERS = 2_500;
const MAX_DEPTH = 16;
const MAX_ELEMENTS = 2_500;

const MPL_SHORT_COLORS: Record<string, string> = {
  b: '#0000ff',
  g: '#008000',
  r: '#ff0000',
  c: '#00bfbf',
  m: '#bf00bf',
  y: '#bfbf00',
  k: '#000000',
  w: '#ffffff',
  'tab:blue': '#1f77b4',
  'tab:orange': '#ff7f0e',
  'tab:green': '#2ca02c',
  'tab:red': '#d62728',
  'tab:purple': '#9467bd',
  'tab:brown': '#8c564b',
  'tab:pink': '#e377c2',
  'tab:gray': '#7f7f7f',
  'tab:grey': '#7f7f7f',
  'tab:olive': '#bcbd22',
  'tab:cyan': '#17becf',
};

type PyValue = unknown;

interface PyFunction {
  __kind: 'function';
  params: Array<{ name: string; defaultExpr?: string }>;
  body: Stmt[];
  closure: Map<string, PyValue>;
}

interface PatchObj {
  __kind: 'patch';
  type: string;
  args: PyValue[];
  kwargs: Record<string, PyValue>;
}

type Stmt =
  | { kind: 'def'; name: string; params: Array<{ name: string; defaultExpr?: string }>; body: Stmt[] }
  | { kind: 'for'; targets: string[]; iterExpr: string; body: Stmt[] }
  | { kind: 'if'; branches: Array<{ cond: string; body: Stmt[] }>; elseBody?: Stmt[] }
  | { kind: 'assign'; targets: string[]; expr: string }
  | { kind: 'return'; expr: string }
  | { kind: 'expr'; expr: string };

interface RenderPrimitive {
  zorder: number;
  order: number;
  svg: string;
}

// ---------------------------------------------------------------------------
// 1. Source Preprocessing: Strip comments & merge multi-line bracketed lines
// ---------------------------------------------------------------------------

function stripInlineComment(line: string): string {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#') {
      return line.slice(0, i);
    }
  }
  return line;
}

function bracketDelta(text: string): number {
  let delta = 0;
  let quote: string | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(' || ch === '[' || ch === '{') {
      delta += 1;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      delta -= 1;
    }
  }
  return delta;
}

interface LogicalLine {
  indent: number;
  text: string;
}

function buildLogicalLines(source: string): LogicalLine[] {
  const rawLines = source.replace(/^\uFEFF/, '').split(/\r?\n/);
  const out: LogicalLine[] = [];
  let buf = '';
  let bufIndent = 0;
  let depth = 0;

  for (const raw of rawLines) {
    const stripped = stripInlineComment(raw);
    if (!stripped.trim()) continue;
    const indentMatch = stripped.match(/^(\s*)/);
    const indent = indentMatch ? indentMatch[1].replace(/\t/g, '    ').length : 0;

    if (depth === 0) {
      buf = stripped.trim();
      bufIndent = indent;
      depth = Math.max(0, bracketDelta(buf));
    } else {
      buf += ` ${stripped.trim()}`;
      depth = Math.max(0, depth + bracketDelta(stripped));
    }

    if (depth === 0 && buf) {
      out.push({ indent: bufIndent, text: buf });
      buf = '';
    }
  }

  if (buf) out.push({ indent: bufIndent, text: buf });
  return out;
}

function splitTopLevel(input: string, sep = ','): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(' || ch === '[' || ch === '{') {
      depth += 1;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      depth -= 1;
    } else if (ch === sep && depth === 0) {
      parts.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = input.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function findTopLevelAssign(line: string): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(' || ch === '[' || ch === '{') {
      depth += 1;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      depth -= 1;
    } else if (ch === '=' && depth === 0) {
      const prev = line[i - 1];
      const next = line[i + 1];
      if (prev === '!' || prev === '<' || prev === '>' || prev === '=' || next === '=') {
        i += 1;
        continue;
      }
      return i;
    }
  }
  return -1;
}

function parseParams(raw: string): Array<{ name: string; defaultExpr?: string }> {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  return splitTopLevel(trimmed).map((p) => {
    const eq = findTopLevelAssign(p);
    if (eq >= 0) {
      return { name: p.slice(0, eq).trim(), defaultExpr: p.slice(eq + 1).trim() };
    }
    return { name: p.trim() };
  });
}

function parseBlock(lines: LogicalLine[], startIdx: number, minIndent: number): { stmts: Stmt[]; nextIdx: number } {
  const stmts: Stmt[] = [];
  let i = startIdx;

  while (i < lines.length && lines[i].indent >= minIndent) {
    const { indent, text } = lines[i];
    if (indent < minIndent) break;

    // Ignore imports & pass
    if (/^(?:import|from)\s+/.test(text) || text === 'pass') {
      i += 1;
      continue;
    }

    // def name(params):
    const defMatch = text.match(/^def\s+([A-Za-z_]\w*)\s*\((.*)\)\s*:$/);
    if (defMatch) {
      const bodyStart = i + 1;
      const bodyIndent = bodyStart < lines.length && lines[bodyStart].indent > indent ? lines[bodyStart].indent : indent + 4;
      const { stmts: body, nextIdx } = parseBlock(lines, bodyStart, bodyIndent);
      stmts.push({ kind: 'def', name: defMatch[1], params: parseParams(defMatch[2]), body });
      i = nextIdx;
      continue;
    }

    // for a, b in iter:
    const forMatch = text.match(/^for\s+(.+?)\s+in\s+(.+):$/);
    if (forMatch) {
      const targets = splitTopLevel(forMatch[1]).map((t) => t.replace(/[()]/g, '').trim()).filter(Boolean);
      const bodyStart = i + 1;
      const bodyIndent = bodyStart < lines.length && lines[bodyStart].indent > indent ? lines[bodyStart].indent : indent + 4;
      const { stmts: body, nextIdx } = parseBlock(lines, bodyStart, bodyIndent);
      stmts.push({ kind: 'for', targets, iterExpr: forMatch[2].trim(), body });
      i = nextIdx;
      continue;
    }

    // if / elif / else
    const ifMatch = text.match(/^if\s+(.+):$/);
    if (ifMatch) {
      const branches: Array<{ cond: string; body: Stmt[] }> = [];
      let elseBody: Stmt[] | undefined;

      const firstStart = i + 1;
      const firstIndent = firstStart < lines.length && lines[firstStart].indent > indent ? lines[firstStart].indent : indent + 4;
      const first = parseBlock(lines, firstStart, firstIndent);
      branches.push({ cond: ifMatch[1].trim(), body: first.stmts });
      i = first.nextIdx;

      while (i < lines.length && lines[i].indent === indent) {
        const elifMatch = lines[i].text.match(/^elif\s+(.+):$/);
        if (elifMatch) {
          const bStart = i + 1;
          const bIndent = bStart < lines.length && lines[bStart].indent > indent ? lines[bStart].indent : indent + 4;
          const b = parseBlock(lines, bStart, bIndent);
          branches.push({ cond: elifMatch[1].trim(), body: b.stmts });
          i = b.nextIdx;
        } else if (/^else\s*:$/.test(lines[i].text)) {
          const eStart = i + 1;
          const eIndent = eStart < lines.length && lines[eStart].indent > indent ? lines[eStart].indent : indent + 4;
          const e = parseBlock(lines, eStart, eIndent);
          elseBody = e.stmts;
          i = e.nextIdx;
          break;
        } else {
          break;
        }
      }
      stmts.push({ kind: 'if', branches, elseBody });
      continue;
    }

    // return
    const retMatch = text.match(/^return(?:\s+(.+))?$/);
    if (retMatch) {
      stmts.push({ kind: 'return', expr: retMatch[1] || 'None' });
      i += 1;
      continue;
    }

    // assignment
    const eqIdx = findTopLevelAssign(text);
    if (eqIdx > 0) {
      const lhs = text.slice(0, eqIdx).trim();
      const rhs = text.slice(eqIdx + 1).trim();
      if (/^[A-Za-z_][\w,\s()]*$/.test(lhs)) {
        const targets = splitTopLevel(lhs).map((t) => t.replace(/[()]/g, '').trim()).filter(Boolean);
        stmts.push({ kind: 'assign', targets, expr: rhs });
        i += 1;
        continue;
      }
    }

    stmts.push({ kind: 'expr', expr: text });
    i += 1;
  }

  return { stmts, nextIdx: i };
}

// ---------------------------------------------------------------------------
// 2. Expression Tokenizer & Safe Recursive-Descent Evaluator
// ---------------------------------------------------------------------------

type Tok =
  | { type: 'num'; val: number }
  | { type: 'str'; val: string }
  | { type: 'id'; val: string }
  | { type: 'op'; val: string };

function tokenizeExpr(input: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      let val = '';
      i += 1;
      while (i < input.length && input[i] !== q) {
        if (input[i] === '\\' && i + 1 < input.length) {
          const esc = input[i + 1];
          val += esc === 'n' ? '\n' : esc === 't' ? '\t' : esc;
          i += 2;
        } else {
          val += input[i];
          i += 1;
        }
      }
      i += 1;
      toks.push({ type: 'str', val });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(input[i + 1] || ''))) {
      let numStr = '';
      while (i < input.length && /[0-9.eE]/.test(input[i])) {
        if ((input[i] === 'e' || input[i] === 'E') && (input[i + 1] === '+' || input[i + 1] === '-')) {
          numStr += input[i] + input[i + 1];
          i += 2;
        } else {
          numStr += input[i];
          i += 1;
        }
      }
      toks.push({ type: 'num', val: Number(numStr) });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let id = '';
      while (i < input.length && /[A-Za-z0-9_]/.test(input[i])) {
        id += input[i];
        i += 1;
      }
      toks.push({ type: 'id', val: id });
      continue;
    }
    const two = input.slice(i, i + 2);
    if (['**', '//', '==', '!=', '<=', '>='].includes(two)) {
      toks.push({ type: 'op', val: two });
      i += 2;
      continue;
    }
    toks.push({ type: 'op', val: ch });
    i += 1;
  }
  return toks;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return Number(n.toFixed(2)).toString();
}

function toNum(v: PyValue, fallback = 0): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function isTruthy(v: PyValue): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false;
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

function resolveColor(value: PyValue, fallback = 'none'): string {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    const c = value.trim();
    if (!c) return fallback;
    if (c.toLowerCase() === 'none') return 'none';
    if (MPL_SHORT_COLORS[c.toLowerCase()]) return MPL_SHORT_COLORS[c.toLowerCase()];
    // Python/matplotlib 0..1 grayscale string e.g. '0.5'
    if (/^\d*\.?\d+$/.test(c)) {
      const g = Math.max(0, Math.min(255, Math.round(Number(c) * 255)));
      return `rgb(${g},${g},${g})`;
    }
    return c;
  }
  if (Array.isArray(value) && value.length >= 3) {
    const r = toNum(value[0]);
    const g = toNum(value[1]);
    const b = toNum(value[2]);
    const scale = r <= 1 && g <= 1 && b <= 1 ? 255 : 1;
    const ri = Math.max(0, Math.min(255, Math.round(r * scale)));
    const gi = Math.max(0, Math.min(255, Math.round(g * scale)));
    const bi = Math.max(0, Math.min(255, Math.round(b * scale)));
    if (value.length >= 4) {
      const a = Math.max(0, Math.min(1, toNum(value[3], 1)));
      return `rgba(${ri},${gi},${bi},${fmtNum(a)})`;
    }
    return `rgb(${ri},${gi},${bi})`;
  }
  return fallback;
}

function isPatchObj(v: PyValue): v is PatchObj {
  return typeof v === 'object' && v !== null && (v as PatchObj).__kind === 'patch';
}

function isPyFunction(v: PyValue): v is PyFunction {
  return typeof v === 'object' && v !== null && (v as PyFunction).__kind === 'function';
}

// ---------------------------------------------------------------------------
// 3. Matplotlib Canvas & Interpreter State
// ---------------------------------------------------------------------------

interface CanvasState {
  xlim: [number, number] | null;
  ylim: [number, number] | null;
  figsize: [number, number];
  dpi: number;
  outputFilename: string;
  primitives: RenderPrimitive[];
  defs: string[];
  defCounter: number;
  skippedCount: number;
  steps: number;
}

function getBounds(state: CanvasState): { x0: number; x1: number; y0: number; y1: number; w: number; h: number } {
  const x0 = state.xlim ? state.xlim[0] : 0;
  const x1 = state.xlim ? state.xlim[1] : 1200;
  const y0 = state.ylim ? state.ylim[0] : 0;
  const y1 = state.ylim ? state.ylim[1] : 900;
  return { x0, x1, y0, y1, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

function addPrimitive(state: CanvasState, zorder: number, svg: string): void {
  if (state.primitives.length >= MAX_ELEMENTS) {
    state.skippedCount += 1;
    return;
  }
  state.primitives.push({ zorder, order: state.primitives.length, svg });
}

function lwToSvg(lw: number, state: CanvasState): string {
  const { w } = getBounds(state);
  // Matplotlib lw is in points (72 pt/in). Scale gently so outlines stay crisp in data coords.
  const ptWidth = Math.max(1, state.figsize[0] * 72);
  const scaled = Math.max(0.5, lw * (w / ptWidth));
  return fmtNum(scaled);
}

function buildStyleAttrs(kwargs: Record<string, PyValue>, state: CanvasState, defaultFill = '#1f77b4'): string {
  const fillFlag = kwargs.fill === undefined ? true : isTruthy(kwargs.fill);
  const baseColor = kwargs.color !== undefined ? resolveColor(kwargs.color) : undefined;
  const fc = kwargs.facecolor ?? kwargs.fc;
  const ec = kwargs.edgecolor ?? kwargs.ec;

  const fill = !fillFlag ? 'none' : fc !== undefined ? resolveColor(fc) : baseColor ?? defaultFill;
  const stroke = ec !== undefined ? resolveColor(ec) : fillFlag ? 'none' : baseColor ?? '#000000';
  const rawLw = kwargs.linewidth ?? kwargs.lw;
  const hasStroke = stroke !== 'none';
  const lw = hasStroke ? lwToSvg(rawLw !== undefined ? toNum(rawLw, 1.5) : 1.5, state) : '0';
  const alpha = kwargs.alpha !== undefined ? toNum(kwargs.alpha, 1) : 1;

  const parts: string[] = [`fill="${escapeXml(fill)}"`];
  if (hasStroke && Number(lw) > 0) {
    parts.push(`stroke="${escapeXml(stroke)}"`, `stroke-width="${lw}"`, 'stroke-linejoin="round"');
  }
  if (kwargs.linestyle === '--' || kwargs.ls === '--') {
    parts.push('stroke-dasharray="10,6"');
  } else if (kwargs.linestyle === ':' || kwargs.ls === ':') {
    parts.push('stroke-dasharray="3,4"');
  }
  if (alpha < 0.999) {
    parts.push(`opacity="${fmtNum(Math.max(0, Math.min(1, alpha)))}"`);
  }
  return parts.join(' ');
}

function renderPatchToSvg(patch: PatchObj, state: CanvasState): void {
  const { x0, y1 } = getBounds(state);
  const sx = (x: number) => x - x0;
  const sy = (y: number) => y1 - y;
  const kw = patch.kwargs;
  const args = patch.args;
  const zorder = toNum(kw.zorder, 2);
  const style = buildStyleAttrs(kw, state);

  switch (patch.type) {
    case 'Circle': {
      const center = Array.isArray(args[0]) ? args[0] : [0, 0];
      const cx = sx(toNum(center[0]));
      const cy = sy(toNum(center[1]));
      const r = Math.max(0, toNum(args[1] ?? kw.radius, 1));
      addPrimitive(state, zorder, `<circle cx="${fmtNum(cx)}" cy="${fmtNum(cy)}" r="${fmtNum(r)}" ${style}/>`);
      return;
    }
    case 'Ellipse': {
      const center = Array.isArray(args[0]) ? args[0] : [0, 0];
      const cx = sx(toNum(center[0]));
      const cy = sy(toNum(center[1]));
      const rx = Math.max(0, toNum(args[1] ?? kw.width, 1) / 2);
      const ry = Math.max(0, toNum(args[2] ?? kw.height, 1) / 2);
      const angle = toNum(args[3] ?? kw.angle, 0);
      const tf = angle ? ` transform="rotate(${fmtNum(-angle)} ${fmtNum(cx)} ${fmtNum(cy)})"` : '';
      addPrimitive(state, zorder, `<ellipse cx="${fmtNum(cx)}" cy="${fmtNum(cy)}" rx="${fmtNum(rx)}" ry="${fmtNum(ry)}"${tf} ${style}/>`);
      return;
    }
    case 'Rectangle':
    case 'FancyBboxPatch': {
      const xy = Array.isArray(args[0]) ? args[0] : [0, 0];
      const rawX = toNum(xy[0]);
      const rawY = toNum(xy[1]);
      const w = toNum(args[1] ?? kw.width, 1);
      const h = toNum(args[2] ?? kw.height, 1);
      const x = sx(rawX);
      const y = sy(rawY + h);
      const angle = toNum(kw.angle, 0);
      const tf = angle ? ` transform="rotate(${fmtNum(-angle)} ${fmtNum(sx(rawX))} ${fmtNum(sy(rawY))})"` : '';
      const roundMatch = typeof kw.boxstyle === 'string' ? kw.boxstyle.match(/rounding_size\s*=\s*([0-9.]+)/i) : null;
      const rxAttr = roundMatch ? ` rx="${fmtNum(Number(roundMatch[1]))}" ry="${fmtNum(Number(roundMatch[1]))}"` : '';
      addPrimitive(
        state,
        zorder,
        `<rect x="${fmtNum(x)}" y="${fmtNum(y)}" width="${fmtNum(Math.abs(w))}" height="${fmtNum(Math.abs(h))}"${rxAttr}${tf} ${style}/>`,
      );
      return;
    }
    case 'Polygon': {
      const pts = Array.isArray(args[0]) ? args[0] : [];
      if (pts.length < 2) return;
      const closed = kw.closed === undefined ? true : isTruthy(kw.closed);
      const ptsStr = pts
        .filter((p): p is PyValue[] => Array.isArray(p) && p.length >= 2)
        .map((p) => `${fmtNum(sx(toNum(p[0])))},${fmtNum(sy(toNum(p[1])))}`)
        .join(' ');
      if (!ptsStr) return;
      const tag = closed ? 'polygon' : 'polyline';
      addPrimitive(state, zorder, `<${tag} points="${ptsStr}" ${style}/>`);
      return;
    }
    case 'Wedge':
    case 'Arc': {
      const center = Array.isArray(args[0]) ? args[0] : [0, 0];
      const cx = sx(toNum(center[0]));
      const cy = sy(toNum(center[1]));
      let rx = 0;
      let ry = 0;
      let t1 = 0;
      let t2 = 360;
      if (patch.type === 'Wedge') {
        rx = ry = Math.max(0, toNum(args[1], 1));
        t1 = toNum(args[2], 0);
        t2 = toNum(args[3], 360);
      } else {
        rx = Math.max(0, toNum(args[1], 1) / 2);
        ry = Math.max(0, toNum(args[2], 1) / 2);
        t1 = toNum(kw.theta1, 0);
        t2 = toNum(kw.theta2, 360);
      }
      const rad1 = (-t1 * Math.PI) / 180;
      const rad2 = (-t2 * Math.PI) / 180;
      const x1p = cx + rx * Math.cos(rad1);
      const y1p = cy + ry * Math.sin(rad1);
      const x2p = cx + rx * Math.cos(rad2);
      const y2p = cy + ry * Math.sin(rad2);
      const largeArc = Math.abs(t2 - t1) > 180 ? 1 : 0;
      const d =
        patch.type === 'Wedge'
          ? `M ${fmtNum(cx)} ${fmtNum(cy)} L ${fmtNum(x1p)} ${fmtNum(y1p)} A ${fmtNum(rx)} ${fmtNum(ry)} 0 ${largeArc} 0 ${fmtNum(x2p)} ${fmtNum(y2p)} Z`
          : `M ${fmtNum(x1p)} ${fmtNum(y1p)} A ${fmtNum(rx)} ${fmtNum(ry)} 0 ${largeArc} 0 ${fmtNum(x2p)} ${fmtNum(y2p)}`;
      const arcStyle = patch.type === 'Arc' ? buildStyleAttrs({ ...kw, fill: false }, state) : style;
      addPrimitive(state, zorder, `<path d="${d}" ${arcStyle}/>`);
      return;
    }
    default:
      state.skippedCount += 1;
  }
}

function renderImshowToSvg(arr: PyValue, kwargs: Record<string, PyValue>, state: CanvasState): void {
  const { x0, x1, y0, y1 } = getBounds(state);
  const extent = Array.isArray(kwargs.extent) && kwargs.extent.length >= 4 ? kwargs.extent : [x0, x1, y0, y1];
  const ex0 = toNum(extent[0], x0);
  const ex1 = toNum(extent[1], x1);
  const ey0 = toNum(extent[2], y0);
  const ey1 = toNum(extent[3], y1);
  const zorder = toNum(kwargs.zorder, 0);
  const alpha = kwargs.alpha !== undefined ? toNum(kwargs.alpha, 1) : 1;

  const rx = ex0 - x0;
  const ry = y1 - Math.max(ey0, ey1);
  const rw = Math.abs(ex1 - ex0);
  const rh = Math.abs(ey1 - ey0);

  if (!Array.isArray(arr) || arr.length === 0) return;
  const rows = arr;
  const firstRow = rows[0];
  if (!Array.isArray(firstRow) || firstRow.length === 0) return;

  // Detect 1×N horizontal gradient (e.g. np.array([[ [r,g,b], [r,g,b] ]]))
  if (rows.length === 1 && firstRow.length >= 2 && Array.isArray(firstRow[0])) {
    const id = `mpl-grad-${++state.defCounter}`;
    const stops = firstRow
      .map((c, idx) => {
        const pct = Math.round((idx / (firstRow.length - 1)) * 100);
        return `<stop offset="${pct}%" stop-color="${escapeXml(resolveColor(c, '#a3daf8'))}"/>`;
      })
      .join('');
    state.defs.push(`<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="0">${stops}</linearGradient>`);
    addPrimitive(
      state,
      zorder,
      `<rect x="${fmtNum(rx)}" y="${fmtNum(ry)}" width="${fmtNum(rw)}" height="${fmtNum(rh)}" fill="url(#${id})"${alpha < 0.999 ? ` opacity="${fmtNum(alpha)}"` : ''}/>`,
    );
    return;
  }

  // Detect N×1 vertical gradient
  if (rows.length >= 2 && firstRow.length === 1 && Array.isArray(firstRow[0])) {
    const id = `mpl-grad-${++state.defCounter}`;
    const stops = rows
      .map((row, idx) => {
        const c = Array.isArray(row) ? row[0] : '#a3daf8';
        const pct = Math.round((idx / (rows.length - 1)) * 100);
        return `<stop offset="${pct}%" stop-color="${escapeXml(resolveColor(c, '#a3daf8'))}"/>`;
      })
      .join('');
    state.defs.push(`<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">${stops}</linearGradient>`);
    addPrimitive(
      state,
      zorder,
      `<rect x="${fmtNum(rx)}" y="${fmtNum(ry)}" width="${fmtNum(rw)}" height="${fmtNum(rh)}" fill="url(#${id})"${alpha < 0.999 ? ` opacity="${fmtNum(alpha)}"` : ''}/>`,
    );
    return;
  }

  // Fallback for small H×W RGB pixel grids
  const hCount = Math.min(rows.length, 32);
  const wCount = Math.min(firstRow.length, 32);
  const cellW = rw / wCount;
  const cellH = rh / hCount;
  const rects: string[] = [];
  for (let r = 0; r < hCount; r += 1) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;
    for (let c = 0; c < wCount; c += 1) {
      const col = resolveColor(row[c], '#cccccc');
      rects.push(
        `<rect x="${fmtNum(rx + c * cellW)}" y="${fmtNum(ry + r * cellH)}" width="${fmtNum(cellW + 0.5)}" height="${fmtNum(cellH + 0.5)}" fill="${escapeXml(col)}"/>`,
      );
    }
  }
  if (rects.length > 0) {
    addPrimitive(state, zorder, `<g${alpha < 0.999 ? ` opacity="${fmtNum(alpha)}"` : ''}>${rects.join('')}</g>`);
  }
}

function executeScript(source: string, state: CanvasState): void {
  const lines = buildLogicalLines(source);
  const { stmts } = parseBlock(lines, 0, 0);
  const globalEnv = new Map<string, PyValue>();

  const figMarker = { __kind: 'fig' };
  const axMarker = { __kind: 'ax' };
  const pltMarker = { __kind: 'plt' };
  const patchesMarker = { __kind: 'patches' };
  const npMarker = { __kind: 'np' };
  const mathMarker = { __kind: 'math' };

  globalEnv.set('plt', pltMarker);
  globalEnv.set('patches', patchesMarker);
  globalEnv.set('mpatches', patchesMarker);
  globalEnv.set('np', npMarker);
  globalEnv.set('math', mathMarker);
  globalEnv.set('True', true);
  globalEnv.set('False', false);
  globalEnv.set('None', null);

  function evalExpr(exprStr: string, env: Map<string, PyValue>, depth: number): PyValue {
    const toks = tokenizeExpr(exprStr);
    let pos = 0;
    const peek = () => toks[pos];
    const next = () => toks[pos++];

    function parseOr(): PyValue {
      let left = parseAnd();
      while (peek()?.type === 'id' && peek()?.val === 'or') {
        next();
        const right = parseAnd();
        left = isTruthy(left) ? left : right;
      }
      return left;
    }

    function parseAnd(): PyValue {
      let left = parseNot();
      while (peek()?.type === 'id' && peek()?.val === 'and') {
        next();
        const right = parseNot();
        left = isTruthy(left) ? right : left;
      }
      return left;
    }

    function parseNot(): PyValue {
      if (peek()?.type === 'id' && peek()?.val === 'not') {
        next();
        return !isTruthy(parseNot());
      }
      return parseCompare();
    }

    function parseCompare(): PyValue {
      let left = parseAdd();
      while (peek()?.type === 'op' && ['==', '!=', '<', '<=', '>', '>='].includes(String(peek()!.val))) {
        const op = String(next().val);
        const right = parseAdd();
        if (op === '==') left = left === right;
        else if (op === '!=') left = left !== right;
        else if (op === '<') left = toNum(left) < toNum(right);
        else if (op === '<=') left = toNum(left) <= toNum(right);
        else if (op === '>') left = toNum(left) > toNum(right);
        else if (op === '>=') left = toNum(left) >= toNum(right);
      }
      return left;
    }

    function parseAdd(): PyValue {
      let left = parseMul();
      while (peek()?.type === 'op' && (peek()!.val === '+' || peek()!.val === '-')) {
        const op = String(next().val);
        const right = parseMul();
        if (op === '+' && (typeof left === 'string' || typeof right === 'string')) {
          left = String(left ?? '') + String(right ?? '');
        } else if (op === '+' && Array.isArray(left) && Array.isArray(right)) {
          left = [...left, ...right];
        } else {
          left = op === '+' ? toNum(left) + toNum(right) : toNum(left) - toNum(right);
        }
      }
      return left;
    }

    function parseMul(): PyValue {
      let left = parseUnary();
      while (peek()?.type === 'op' && ['*', '/', '//', '%'].includes(String(peek()!.val))) {
        const op = String(next().val);
        const right = parseUnary();
        const r = toNum(right, 1);
        if (op === '*') left = toNum(left) * toNum(right);
        else if (op === '/') left = r === 0 ? 0 : toNum(left) / r;
        else if (op === '//') left = r === 0 ? 0 : Math.floor(toNum(left) / r);
        else left = r === 0 ? 0 : toNum(left) % r;
      }
      return left;
    }

    function parseUnary(): PyValue {
      if (peek()?.type === 'op' && (peek()!.val === '-' || peek()!.val === '+')) {
        const op = String(next().val);
        const val = parseUnary();
        return op === '-' ? -toNum(val) : toNum(val);
      }
      return parsePower();
    }

    function parsePower(): PyValue {
      const base = parsePostfix();
      if (peek()?.type === 'op' && peek()!.val === '**') {
        next();
        const exp = parseUnary();
        return Math.pow(toNum(base), toNum(exp));
      }
      return base;
    }

    function parseCallArgs(): { args: PyValue[]; kwargs: Record<string, PyValue> } {
      const args: PyValue[] = [];
      const kwargs: Record<string, PyValue> = {};
      if (peek()?.type === 'op' && peek()!.val === ')') {
        next();
        return { args, kwargs };
      }
      while (pos < toks.length) {
        if (
          peek()?.type === 'id' &&
          toks[pos + 1]?.type === 'op' &&
          toks[pos + 1]?.val === '='
        ) {
          const key = String(next().val);
          next(); // '='
          kwargs[key] = parseOr();
        } else {
          args.push(parseOr());
        }
        if (peek()?.type === 'op' && peek()!.val === ',') {
          next();
          if (peek()?.type === 'op' && peek()!.val === ')') {
            next();
            break;
          }
          continue;
        }
        if (peek()?.type === 'op' && peek()!.val === ')') {
          next();
          break;
        }
        break;
      }
      return { args, kwargs };
    }

    function invokeCall(target: PyValue, args: PyValue[], kwargs: Record<string, PyValue>): PyValue {
      if (isPyFunction(target)) {
        if (depth >= MAX_DEPTH) return null;
        const localEnv = new Map(target.closure);
        target.params.forEach((p, idx) => {
          if (idx < args.length) localEnv.set(p.name, args[idx]);
          else if (Object.prototype.hasOwnProperty.call(kwargs, p.name)) localEnv.set(p.name, kwargs[p.name]);
          else if (p.defaultExpr !== undefined) localEnv.set(p.name, evalExpr(p.defaultExpr, target.closure, depth + 1));
          else localEnv.set(p.name, null);
        });
        const res = runStmts(target.body, localEnv, depth + 1);
        return res.returned ? res.value : null;
      }
      if (typeof target === 'function') {
        return (target as (a: PyValue[], k: Record<string, PyValue>) => PyValue)(args, kwargs);
      }
      return null;
    }

    function resolveAttr(obj: PyValue, attr: string): PyValue {
      if (obj === patchesMarker || obj === pltMarker) {
        if (['Circle', 'Ellipse', 'Rectangle', 'Polygon', 'Wedge', 'Arc', 'FancyBboxPatch'].includes(attr)) {
          return (args: PyValue[], kwargs: Record<string, PyValue>): PatchObj => ({
            __kind: 'patch',
            type: attr,
            args,
            kwargs,
          });
        }
      }
      if (obj === pltMarker) {
        if (attr === 'subplots') {
          return (_args: PyValue[], kwargs: Record<string, PyValue>) => {
            if (Array.isArray(kwargs.figsize) && kwargs.figsize.length >= 2) {
              state.figsize = [Math.max(1, toNum(kwargs.figsize[0], 12)), Math.max(1, toNum(kwargs.figsize[1], 9))];
            }
            if (kwargs.dpi !== undefined) {
              state.dpi = Math.max(50, Math.min(300, toNum(kwargs.dpi, 100)));
            }
            return [figMarker, axMarker];
          };
        }
        if (attr === 'figure') {
          return (_args: PyValue[], kwargs: Record<string, PyValue>) => {
            if (Array.isArray(kwargs.figsize) && kwargs.figsize.length >= 2) {
              state.figsize = [Math.max(1, toNum(kwargs.figsize[0], 12)), Math.max(1, toNum(kwargs.figsize[1], 9))];
            }
            if (kwargs.dpi !== undefined) {
              state.dpi = Math.max(50, Math.min(300, toNum(kwargs.dpi, 100)));
            }
            return figMarker;
          };
        }
        if (attr === 'gca') return () => axMarker;
        if (attr === 'savefig') {
          return (args: PyValue[]) => {
            if (typeof args[0] === 'string' && args[0].trim()) {
              state.outputFilename = args[0].split('/').pop() || state.outputFilename;
            }
            return null;
          };
        }
        if (attr === 'xlim') return (args: PyValue[]) => { if (args.length >= 2) state.xlim = [toNum(args[0]), toNum(args[1])]; return null; };
        if (attr === 'ylim') return (args: PyValue[]) => { if (args.length >= 2) state.ylim = [toNum(args[0]), toNum(args[1])]; return null; };
        if (attr === 'plot') return resolveAttr(axMarker, 'plot');
        if (attr === 'fill') return resolveAttr(axMarker, 'fill');
        if (attr === 'text') return resolveAttr(axMarker, 'text');
        if (attr === 'scatter') return resolveAttr(axMarker, 'scatter');
        if (attr === 'imshow') return resolveAttr(axMarker, 'imshow');
        return () => null;
      }
      if (obj === axMarker) {
        if (attr === 'set_xlim') {
          return (args: PyValue[]) => {
            if (Array.isArray(args[0])) state.xlim = [toNum(args[0][0]), toNum(args[0][1])];
            else if (args.length >= 2) state.xlim = [toNum(args[0]), toNum(args[1])];
            return null;
          };
        }
        if (attr === 'set_ylim') {
          return (args: PyValue[]) => {
            if (Array.isArray(args[0])) state.ylim = [toNum(args[0][0]), toNum(args[0][1])];
            else if (args.length >= 2) state.ylim = [toNum(args[0]), toNum(args[1])];
            return null;
          };
        }
        if (attr === 'add_patch') {
          return (args: PyValue[]) => {
            if (isPatchObj(args[0])) renderPatchToSvg(args[0], state);
            return null;
          };
        }
        if (attr === 'imshow') {
          return (args: PyValue[], kwargs: Record<string, PyValue>) => {
            renderImshowToSvg(args[0], kwargs, state);
            return null;
          };
        }
        if (attr === 'plot') {
          return (args: PyValue[], kwargs: Record<string, PyValue>) => {
            const xs = Array.isArray(args[0]) ? args[0] : [];
            const ys = Array.isArray(args[1]) ? args[1] : [];
            if (xs.length === 0 || ys.length === 0) return null;
            const { x0, y1 } = getBounds(state);
            const sx = (x: number) => x - x0;
            const sy = (y: number) => y1 - y;
            const n = Math.min(xs.length, ys.length);
            const pts: string[] = [];
            for (let k = 0; k < n; k += 1) {
              pts.push(`${fmtNum(sx(toNum(xs[k])))},${fmtNum(sy(toNum(ys[k])))}`);
            }
            const stroke = resolveColor(kwargs.color ?? kwargs.c, '#1f77b4');
            const lw = lwToSvg(toNum(kwargs.linewidth ?? kwargs.lw, 1.5), state);
            const cap = kwargs.solid_capstyle === 'round' ? 'round' : kwargs.solid_capstyle === 'butt' ? 'butt' : 'round';
            const alpha = kwargs.alpha !== undefined ? toNum(kwargs.alpha, 1) : 1;
            const zorder = toNum(kwargs.zorder, 2);
            const dash =
              kwargs.linestyle === '--' || kwargs.ls === '--'
                ? ' stroke-dasharray="10,6"'
                : kwargs.linestyle === ':' || kwargs.ls === ':'
                  ? ' stroke-dasharray="3,4"'
                  : '';
            addPrimitive(
              state,
              zorder,
              `<polyline points="${pts.join(' ')}" fill="none" stroke="${escapeXml(stroke)}" stroke-width="${lw}" stroke-linecap="${cap}" stroke-linejoin="round"${dash}${alpha < 0.999 ? ` opacity="${fmtNum(alpha)}"` : ''}/>`,
            );
            return null;
          };
        }
        if (attr === 'fill') {
          return (args: PyValue[], kwargs: Record<string, PyValue>) => {
            const xs = Array.isArray(args[0]) ? args[0] : [];
            const ys = Array.isArray(args[1]) ? args[1] : [];
            const pts: PyValue[] = [];
            for (let k = 0; k < Math.min(xs.length, ys.length); k += 1) {
              pts.push([xs[k], ys[k]]);
            }
            renderPatchToSvg({ __kind: 'patch', type: 'Polygon', args: [pts], kwargs }, state);
            return null;
          };
        }
        if (attr === 'scatter') {
          return (args: PyValue[], kwargs: Record<string, PyValue>) => {
            const xs = Array.isArray(args[0]) ? args[0] : [args[0]];
            const ys = Array.isArray(args[1]) ? args[1] : [args[1]];
            const r = Math.max(1, Math.sqrt(toNum(kwargs.s, 36)) / 2);
            const col = resolveColor(kwargs.c ?? kwargs.color, '#1f77b4');
            const { x0, y1 } = getBounds(state);
            const zorder = toNum(kwargs.zorder, 2);
            for (let k = 0; k < Math.min(xs.length, ys.length); k += 1) {
              addPrimitive(
                state,
                zorder,
                `<circle cx="${fmtNum(toNum(xs[k]) - x0)}" cy="${fmtNum(y1 - toNum(ys[k]))}" r="${fmtNum(r)}" fill="${escapeXml(col)}"/>`,
              );
            }
            return null;
          };
        }
        if (attr === 'text') {
          return (args: PyValue[], kwargs: Record<string, PyValue>) => {
            const { x0, y1 } = getBounds(state);
            const tx = toNum(args[0]) - x0;
            const ty = y1 - toNum(args[1]);
            const label = String(args[2] ?? '');
            const fs = Math.max(6, toNum(kwargs.fontsize, 16) * (getBounds(state).w / (state.figsize[0] * 72)) * 1.4);
            const col = resolveColor(kwargs.color, '#111111');
            const anchor = kwargs.ha === 'center' ? 'middle' : kwargs.ha === 'right' ? 'end' : 'start';
            const fw = kwargs.fontweight === 'bold' ? ' font-weight="bold"' : '';
            const zorder = toNum(kwargs.zorder, 10);
            addPrimitive(
              state,
              zorder,
              `<text x="${fmtNum(tx)}" y="${fmtNum(ty)}" fill="${escapeXml(col)}" font-family="sans-serif" font-size="${fmtNum(fs)}" text-anchor="${anchor}"${fw}>${escapeXml(label)}</text>`,
            );
            return null;
          };
        }
        if (attr === 'axhline') {
          return (args: PyValue[], kwargs: Record<string, PyValue>) => {
            const { x0, x1, y1 } = getBounds(state);
            const y = y1 - toNum(args[0] ?? kwargs.y, 0);
            const stroke = resolveColor(kwargs.color, '#333333');
            const lw = lwToSvg(toNum(kwargs.lw ?? kwargs.linewidth, 1), state);
            addPrimitive(
              state,
              toNum(kwargs.zorder, 1),
              `<line x1="0" y1="${fmtNum(y)}" x2="${fmtNum(x1 - x0)}" y2="${fmtNum(y)}" stroke="${escapeXml(stroke)}" stroke-width="${lw}"/>`,
            );
            return null;
          };
        }
        if (attr === 'axvline') {
          return (args: PyValue[], kwargs: Record<string, PyValue>) => {
            const { x0, y0, y1 } = getBounds(state);
            const x = toNum(args[0] ?? kwargs.x, 0) - x0;
            const stroke = resolveColor(kwargs.color, '#333333');
            const lw = lwToSvg(toNum(kwargs.lw ?? kwargs.linewidth, 1), state);
            addPrimitive(
              state,
              toNum(kwargs.zorder, 1),
              `<line x1="${fmtNum(x)}" y1="0" x2="${fmtNum(x)}" y2="${fmtNum(y1 - y0)}" stroke="${escapeXml(stroke)}" stroke-width="${lw}"/>`,
            );
            return null;
          };
        }
        return () => null;
      }
      if (obj === npMarker) {
        if (attr === 'array') return (args: PyValue[]) => args[0];
        if (attr === 'linspace') {
          return (args: PyValue[]) => {
            const start = toNum(args[0], 0);
            const stop = toNum(args[1], 1);
            const count = Math.max(1, Math.min(200, Math.round(toNum(args[2], 50))));
            const out: number[] = [];
            for (let k = 0; k < count; k += 1) {
              out.push(count === 1 ? start : start + ((stop - start) * k) / (count - 1));
            }
            return out;
          };
        }
        if (attr === 'arange') {
          return (args: PyValue[]) => {
            const start = args.length >= 2 ? toNum(args[0], 0) : 0;
            const stop = args.length >= 2 ? toNum(args[1], 0) : toNum(args[0], 0);
            const step = args.length >= 3 ? toNum(args[2], 1) : 1;
            const out: number[] = [];
            if (step === 0) return out;
            for (let v = start; step > 0 ? v < stop : v > stop; v += step) {
              out.push(v);
              if (out.length >= 300) break;
            }
            return out;
          };
        }
        if (attr === 'sin') return (args: PyValue[]) => Array.isArray(args[0]) ? args[0].map((v) => Math.sin(toNum(v))) : Math.sin(toNum(args[0]));
        if (attr === 'cos') return (args: PyValue[]) => Array.isArray(args[0]) ? args[0].map((v) => Math.cos(toNum(v))) : Math.cos(toNum(args[0]));
        if (attr === 'pi') return Math.PI;
        if (attr === 'deg2rad' || attr === 'radians') return (args: PyValue[]) => (toNum(args[0]) * Math.PI) / 180;
        return () => [];
      }
      if (obj === mathMarker) {
        if (attr === 'sin') return (args: PyValue[]) => Math.sin(toNum(args[0]));
        if (attr === 'cos') return (args: PyValue[]) => Math.cos(toNum(args[0]));
        if (attr === 'sqrt') return (args: PyValue[]) => Math.sqrt(Math.max(0, toNum(args[0])));
        if (attr === 'pi') return Math.PI;
        return () => 0;
      }
      if (Array.isArray(obj) && attr === 'reshape') {
        return () => obj;
      }
      if (obj === figMarker) {
        return () => null;
      }
      return null;
    }

    function parsePostfix(): PyValue {
      let val = parsePrimary();
      while (pos < toks.length) {
        const tok = peek();
        if (tok?.type === 'op' && tok.val === '.') {
          next();
          const attrTok = next();
          if (attrTok?.type === 'id') val = resolveAttr(val, attrTok.val);
          continue;
        }
        if (tok?.type === 'op' && tok.val === '(') {
          next();
          const { args, kwargs } = parseCallArgs();
          val = invokeCall(val, args, kwargs);
          continue;
        }
        if (tok?.type === 'op' && tok.val === '[') {
          next();
          const idx = toNum(parseOr(), 0);
          if (peek()?.type === 'op' && peek()!.val === ']') next();
          if (Array.isArray(val)) {
            const norm = idx < 0 ? val.length + Math.trunc(idx) : Math.trunc(idx);
            val = val[norm] ?? null;
          } else {
            val = null;
          }
          continue;
        }
        break;
      }
      return val;
    }

    function parsePrimary(): PyValue {
      const tok = peek();
      if (!tok) return null;
      if (tok.type === 'num') { next(); return tok.val; }
      if (tok.type === 'str') { next(); return tok.val; }
      if (tok.type === 'id') {
        next();
        const name = tok.val;
        if (name === 'range') {
          return (args: PyValue[]) => {
            const start = args.length >= 2 ? Math.trunc(toNum(args[0])) : 0;
            const stop = args.length >= 2 ? Math.trunc(toNum(args[1])) : Math.trunc(toNum(args[0]));
            const step = args.length >= 3 ? Math.trunc(toNum(args[2], 1)) : 1;
            const out: number[] = [];
            if (step === 0) return out;
            for (let k = start; step > 0 ? k < stop : k > stop; k += step) {
              out.push(k);
              if (out.length >= MAX_LOOP_ITERS) break;
            }
            return out;
          };
        }
        if (name === 'len') return (args: PyValue[]) => (Array.isArray(args[0]) || typeof args[0] === 'string' ? args[0].length : 0);
        if (name === 'abs') return (args: PyValue[]) => Math.abs(toNum(args[0]));
        if (name === 'min') return (args: PyValue[]) => Math.min(...(Array.isArray(args[0]) ? args[0] : args).map((v) => toNum(v)));
        if (name === 'max') return (args: PyValue[]) => Math.max(...(Array.isArray(args[0]) ? args[0] : args).map((v) => toNum(v)));
        if (name === 'round') return (args: PyValue[]) => Number(toNum(args[0]).toFixed(Math.max(0, Math.trunc(toNum(args[1], 0)))));
        if (name === 'int') return (args: PyValue[]) => Math.trunc(toNum(args[0]));
        if (name === 'float') return (args: PyValue[]) => toNum(args[0]);
        if (name === 'str') return (args: PyValue[]) => String(args[0] ?? '');
        if (name === 'list' || name === 'tuple') return (args: PyValue[]) => (Array.isArray(args[0]) ? [...args[0]] : []);
        if (env.has(name)) return env.get(name);
        if (globalEnv.has(name)) return globalEnv.get(name);
        return null;
      }
      if (tok.type === 'op' && tok.val === '(') {
        next();
        if (peek()?.type === 'op' && peek()!.val === ')') {
          next();
          return [];
        }
        const first = parseOr();
        if (peek()?.type === 'op' && peek()!.val === ',') {
          const items: PyValue[] = [first];
          while (peek()?.type === 'op' && peek()!.val === ',') {
            next();
            if (peek()?.type === 'op' && peek()!.val === ')') break;
            items.push(parseOr());
          }
          if (peek()?.type === 'op' && peek()!.val === ')') next();
          return items;
        }
        if (peek()?.type === 'op' && peek()!.val === ')') next();
        return first;
      }
      if (tok.type === 'op' && tok.val === '[') {
        next();
        const items: PyValue[] = [];
        while (pos < toks.length && !(peek()?.type === 'op' && peek()!.val === ']')) {
          items.push(parseOr());
          if (peek()?.type === 'op' && peek()!.val === ',') {
            next();
            continue;
          }
          break;
        }
        if (peek()?.type === 'op' && peek()!.val === ']') next();
        return items;
      }
      if (tok.type === 'op' && tok.val === '{') {
        next();
        const dict: Record<string, PyValue> = {};
        while (pos < toks.length && !(peek()?.type === 'op' && peek()!.val === '}')) {
          const k = String(parseOr() ?? '');
          if (peek()?.type === 'op' && peek()!.val === ':') next();
          dict[k] = parseOr();
          if (peek()?.type === 'op' && peek()!.val === ',') {
            next();
            continue;
          }
          break;
        }
        if (peek()?.type === 'op' && peek()!.val === '}') next();
        return dict;
      }
      next();
      return null;
    }

    return parseOr();
  }

  function runStmts(list: Stmt[], env: Map<string, PyValue>, depth: number): { returned: boolean; value: PyValue } {
    for (const stmt of list) {
      state.steps += 1;
      if (state.steps > MAX_STEPS) return { returned: false, value: null };

      if (stmt.kind === 'def') {
        env.set(stmt.name, {
          __kind: 'function',
          params: stmt.params,
          body: stmt.body,
          closure: env,
        } satisfies PyFunction);
      } else if (stmt.kind === 'assign') {
        const rhsParts = splitTopLevel(stmt.expr);
        const val: PyValue =
          rhsParts.length > 1
            ? rhsParts.map((part) => evalExpr(part, env, depth))
            : evalExpr(stmt.expr, env, depth);
        if (stmt.targets.length === 1) {
          env.set(stmt.targets[0], val);
        } else if (Array.isArray(val)) {
          stmt.targets.forEach((t, idx) => env.set(t, val[idx] ?? null));
        }
      } else if (stmt.kind === 'for') {
        const iter = evalExpr(stmt.iterExpr, env, depth);
        if (!Array.isArray(iter)) continue;
        const limit = Math.min(iter.length, MAX_LOOP_ITERS);
        for (let k = 0; k < limit; k += 1) {
          const item = iter[k];
          if (stmt.targets.length === 1) {
            env.set(stmt.targets[0], item);
          } else if (Array.isArray(item)) {
            stmt.targets.forEach((t, idx) => env.set(t, item[idx] ?? null));
          }
          const res = runStmts(stmt.body, env, depth);
          if (res.returned) return res;
        }
      } else if (stmt.kind === 'if') {
        let matched = false;
        for (const br of stmt.branches) {
          if (isTruthy(evalExpr(br.cond, env, depth))) {
            const res = runStmts(br.body, env, depth);
            if (res.returned) return res;
            matched = true;
            break;
          }
        }
        if (!matched && stmt.elseBody) {
          const res = runStmts(stmt.elseBody, env, depth);
          if (res.returned) return res;
        }
      } else if (stmt.kind === 'return') {
        const retParts = splitTopLevel(stmt.expr);
        const retVal: PyValue =
          retParts.length > 1
            ? retParts.map((part) => evalExpr(part, env, depth))
            : evalExpr(stmt.expr, env, depth);
        return { returned: true, value: retVal };
      } else if (stmt.kind === 'expr') {
        evalExpr(stmt.expr, env, depth);
      }
    }
    return { returned: false, value: null };
  }

  runStmts(stmts, globalEnv, 0);
}

// ---------------------------------------------------------------------------
// 4. Public Detector & Renderer Entry Point
// ---------------------------------------------------------------------------

/**
 * Detect a Python matplotlib vector drawing script (e.g. patches.Circle/Ellipse/Polygon/Rectangle,
 * ax.plot, ax.imshow gradients) and safely render it into standalone SVG artwork in the browser.
 */
export function renderMatplotlibScript(rawInput: string): MatplotlibRenderResult | null {
  const text = rawInput.replace(/^\uFEFF/, '').trim();
  if (!text || text.length < 32 || text.length > 500_000) return null;
  if (text.startsWith('{') || text.startsWith('[') || text.includes('===== TEXTVAULT PACKAGE BEGIN =====')) {
    return null;
  }

  const hasMatplotlib =
    /\bmatplotlib\b/i.test(text) ||
    /\b(?:plt\.subplots|patches\.(?:Circle|Ellipse|Rectangle|Polygon|Wedge|Arc|FancyBboxPatch)|mpatches\.)/i.test(text);
  if (!hasMatplotlib) return null;

  const hasDrawingCall =
    /\b(?:add_patch|patches\.(?:Circle|Ellipse|Rectangle|Polygon|Wedge|Arc|FancyBboxPatch)|mpatches\.|ax\.plot|plt\.plot|ax\.fill|ax\.imshow|ax\.scatter|ax\.text)\s*\(/i.test(
      text,
    );
  if (!hasDrawingCall) return null;

  const saveMatch = text.match(/savefig\s*\(\s*['"]([^'"]+)['"]/i);
  const defaultOut = saveMatch?.[1]?.split('/').pop() || 'matplotlib-artwork.png';

  const state: CanvasState = {
    xlim: null,
    ylim: null,
    figsize: [12, 9],
    dpi: 100,
    outputFilename: defaultOut,
    primitives: [],
    defs: [],
    defCounter: 0,
    skippedCount: 0,
    steps: 0,
  };

  executeScript(text, state);

  if (state.primitives.length === 0) return null;

  // Sort strictly by zorder, keeping insertion order stable for ties
  state.primitives.sort((a, b) => (a.zorder !== b.zorder ? a.zorder - b.zorder : a.order - b.order));

  const { w, h } = getBounds(state);
  const defsBlock = state.defs.length > 0 ? `<defs>${state.defs.join('')}</defs>` : '';
  const body = state.primitives.map((p) => p.svg).join('\n');
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmtNum(w)}" height="${fmtNum(h)}" viewBox="0 0 ${fmtNum(w)} ${fmtNum(h)}">`,
    defsBlock,
    `<rect width="${fmtNum(w)}" height="${fmtNum(h)}" fill="#ffffff"/>`,
    body,
    `</svg>`,
  ]
    .filter(Boolean)
    .join('\n');

  return {
    svg,
    width: Math.round(w),
    height: Math.round(h),
    outputFilename: state.outputFilename,
    elementCount: state.primitives.length,
    skippedCount: state.skippedCount,
    rawScript: rawInput.replace(/^\uFEFF/, ''),
  };
}
