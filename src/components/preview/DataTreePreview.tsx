import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { load as yamlLoad } from 'js-yaml';
import { CopyButton } from '../CopyButton';

interface TreeNodeProps {
  label: string;
  value: unknown;
  depth: number;
  onNotify?: (msg: string) => void;
}

function TreeNode({ label, value, depth, onNotify }: TreeNodeProps) {
  const [open, setOpen] = useState(depth < 2);

  if (value !== null && typeof value === 'object') {
    const isArr = Array.isArray(value);
    const entries: Array<[string, unknown]> = isArr
      ? value.map((item, idx) => [String(idx), item])
      : Object.entries(value as Record<string, unknown>);
    const summary = isArr ? `[${entries.length}]` : `{${entries.length}}`;

    return (
      <div className="font-mono-data text-xs leading-6">
        <div className="group flex items-center gap-1 hover:bg-[var(--surface-2)] rounded px-1">
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="inline-flex items-center gap-1 text-left flex-1 min-w-0"
            aria-expanded={open}
          >
            {open ? (
              <ChevronDown className="w-3 h-3 text-[var(--text-subtle)] shrink-0" aria-hidden="true" />
            ) : (
              <ChevronRight className="w-3 h-3 text-[var(--text-subtle)] shrink-0" aria-hidden="true" />
            )}
            <span className="text-[var(--text)] font-medium truncate">{label}</span>
            <span className="text-[var(--text-subtle)]">{summary}</span>
          </button>
          <span className="opacity-0 group-hover:opacity-100 transition-opacity">
            <CopyButton
              value={() => JSON.stringify(value, null, 2)}
              label="Copy"
              variant="icon"
              onCopied={onNotify}
            />
          </span>
        </div>
        {open && entries.length > 0 && (
          <div className="pl-4 border-l border-[var(--border)] ml-2">
            {entries.slice(0, 120).map(([k, v]) => (
              <TreeNode key={k} label={k} value={v} depth={depth + 1} onNotify={onNotify} />
            ))}
            {entries.length > 120 && (
              <div className="text-[11px] text-[var(--text-subtle)] px-2 py-1">
                …{entries.length - 120} more items omitted in tree view
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  const formatted =
    typeof value === 'string'
      ? `"${value.length > 160 ? value.slice(0, 160) + '…' : value}"`
      : String(value);
  const valCls =
    typeof value === 'string'
      ? 'text-emerald-700 dark:text-emerald-400'
      : typeof value === 'number'
        ? 'text-[var(--accent-text)]'
        : typeof value === 'boolean'
          ? 'text-amber-700 dark:text-amber-400'
          : 'text-[var(--text-subtle)]';

  return (
    <div className="group flex items-start gap-1.5 px-1 pl-5 hover:bg-[var(--surface-2)] rounded font-mono-data text-xs leading-6">
      <span className="text-[var(--text)] shrink-0">{label}:</span>
      <span className={`${valCls} break-all flex-1`}>{formatted}</span>
      <span className="opacity-0 group-hover:opacity-100 transition-opacity">
        <CopyButton value={String(value)} label="Copy value" variant="icon" onCopied={onNotify} />
      </span>
    </div>
  );
}

function xmlToObject(xmlText: string): unknown {
  if (typeof DOMParser === 'undefined') return null;
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) return null;

  const walk = (el: Element): unknown => {
    const obj: Record<string, unknown> = {};
    if (el.attributes.length > 0) {
      const attrs: Record<string, string> = {};
      for (let i = 0; i < el.attributes.length; i += 1) {
        attrs[`@${el.attributes[i].name}`] = el.attributes[i].value;
      }
      obj.$attrs = attrs;
    }
    const children = Array.from(el.children);
    if (children.length === 0) {
      const text = (el.textContent || '').trim();
      if (Object.keys(obj).length === 0) return text;
      if (text) obj.$text = text;
      return obj;
    }
    for (const child of children) {
      const key = child.tagName;
      const val = walk(child);
      if (key in obj) {
        const existing = obj[key];
        obj[key] = Array.isArray(existing) ? [...existing, val] : [existing, val];
      } else {
        obj[key] = val;
      }
    }
    return obj;
  };
  return { [doc.documentElement.tagName]: walk(doc.documentElement) };
}

export function DataTreePreview({
  text,
  format,
  onNotify,
}: {
  text: string;
  format: 'json' | 'yaml' | 'xml';
  onNotify?: (msg: string) => void;
}) {
  const parsed = useMemo<{ ok: true; data: unknown } | { ok: false; error: string }>(() => {
    try {
      if (format === 'json') return { ok: true, data: JSON.parse(text) };
      if (format === 'yaml') return { ok: true, data: yamlLoad(text) };
      const xmlObj = xmlToObject(text);
      if (xmlObj === null) return { ok: false, error: 'Malformed XML syntax — switch to Code view to inspect.' };
      return { ok: true, data: xmlObj };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Unable to parse structured tree.' };
    }
  }, [text, format]);

  if (!parsed.ok) {
    return (
      <div className="p-3 rounded-[6px] border border-[var(--border)] bg-[var(--warning-soft)] text-xs text-[var(--warning)]">
        Tree view unavailable: {parsed.error}
      </div>
    );
  }

  return (
    <div className="p-3 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] max-h-[420px] overflow-auto vault-scroll">
      <TreeNode label="root" value={parsed.data} depth={0} onNotify={onNotify} />
    </div>
  );
}
