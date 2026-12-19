import {
  Archive,
  Binary,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Film,
  Image as ImageIcon,
  Music,
  Presentation,
} from 'lucide-react';
import type { FileCategory } from '../types/vault';

interface FileIconProps {
  category: FileCategory;
  className?: string;
}

const STYLE_MAP: Record<FileCategory, { color: string; bg: string }> = {
  image: { color: 'text-[var(--accent-text)]', bg: 'bg-[var(--accent-soft)]' },
  video: { color: 'text-[var(--danger)]', bg: 'bg-[var(--danger-bg)]' },
  audio: { color: 'text-[var(--success)]', bg: 'bg-[var(--success-bg)]' },
  pdf: { color: 'text-[var(--warn)]', bg: 'bg-[var(--warn-bg)]' },
  docx: { color: 'text-[var(--accent-text)]', bg: 'bg-[var(--accent-soft)]' },
  xlsx: { color: 'text-[var(--success)]', bg: 'bg-[var(--success-bg)]' },
  pptx: { color: 'text-[var(--warn)]', bg: 'bg-[var(--warn-bg)]' },
  text: { color: 'text-[var(--text-muted)]', bg: 'bg-[var(--surface-2)]' },
  archive: { color: 'text-[var(--text-muted)]', bg: 'bg-[var(--surface-2)]' },
  unknown: { color: 'text-[var(--text-subtle)]', bg: 'bg-[var(--surface-2)]' },
};

export function FileIcon({ category, className = 'w-5 h-5' }: FileIconProps) {
  switch (category) {
    case 'image':
      return <ImageIcon className={className} aria-hidden="true" />;
    case 'video':
      return <Film className={className} aria-hidden="true" />;
    case 'audio':
      return <Music className={className} aria-hidden="true" />;
    case 'pdf':
      return <FileText className={className} aria-hidden="true" />;
    case 'docx':
      return <FileText className={className} aria-hidden="true" />;
    case 'xlsx':
      return <FileSpreadsheet className={className} aria-hidden="true" />;
    case 'pptx':
      return <Presentation className={className} aria-hidden="true" />;
    case 'text':
      return <FileCode2 className={className} aria-hidden="true" />;
    case 'archive':
      return <Archive className={className} aria-hidden="true" />;
    default:
      return <Binary className={className} aria-hidden="true" />;
  }
}

export function FileBadgeIcon({ category, size = 'md' }: { category: FileCategory; size?: 'sm' | 'md' | 'lg' }) {
  const styles = STYLE_MAP[category] || STYLE_MAP.unknown;
  const dims = size === 'sm' ? 'w-8 h-8 rounded-[6px]' : size === 'lg' ? 'w-12 h-12 rounded-[8px]' : 'w-9 h-9 rounded-[6px]';
  const iconDims = size === 'sm' ? 'w-4 h-4' : size === 'lg' ? 'w-6 h-6' : 'w-4.5 h-4.5';
  return (
    <div className={`${dims} ${styles.bg} ${styles.color} border border-[var(--border)] flex items-center justify-center shrink-0`}>
      <FileIcon category={category} className={iconDims} />
    </div>
  );
}
