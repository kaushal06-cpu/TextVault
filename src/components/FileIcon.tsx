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
  image: { color: 'text-indigo-600 dark:text-indigo-400', bg: 'bg-indigo-50 dark:bg-indigo-950/60' },
  video: { color: 'text-rose-600 dark:text-rose-400', bg: 'bg-rose-50 dark:bg-rose-950/60' },
  audio: { color: 'text-teal-600 dark:text-teal-400', bg: 'bg-teal-50 dark:bg-teal-950/60' },
  pdf: { color: 'text-amber-700 dark:text-amber-400', bg: 'bg-amber-50 dark:bg-amber-950/60' },
  docx: { color: 'text-blue-600 dark:text-blue-400', bg: 'bg-blue-50 dark:bg-blue-950/60' },
  xlsx: { color: 'text-emerald-700 dark:text-emerald-400', bg: 'bg-emerald-50 dark:bg-emerald-950/60' },
  pptx: { color: 'text-orange-600 dark:text-orange-400', bg: 'bg-orange-50 dark:bg-orange-950/60' },
  text: { color: 'text-slate-700 dark:text-slate-300', bg: 'bg-slate-100 dark:bg-slate-800/80' },
  archive: { color: 'text-violet-600 dark:text-violet-400', bg: 'bg-violet-50 dark:bg-violet-950/60' },
  unknown: { color: 'text-slate-600 dark:text-slate-400', bg: 'bg-slate-100 dark:bg-slate-800/80' },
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
  const dims = size === 'sm' ? 'w-8 h-8 rounded-lg' : size === 'lg' ? 'w-14 h-14 rounded-2xl' : 'w-10 h-10 rounded-xl';
  const iconDims = size === 'sm' ? 'w-4 h-4' : size === 'lg' ? 'w-7 h-7' : 'w-5 h-5';
  return (
    <div className={`${dims} ${styles.bg} ${styles.color} flex items-center justify-center shrink-0`}>
      <FileIcon category={category} className={iconDims} />
    </div>
  );
}
