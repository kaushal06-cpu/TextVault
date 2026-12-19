import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { copyText } from '../core/browser';

export interface CopyButtonProps {
  /** Text or lazy getter returning the exact string to copy. */
  value: string | (() => string);
  label?: string;
  copiedLabel?: string;
  toastText?: string;
  onCopied?: (message: string) => void;
  variant?: 'default' | 'subtle' | 'primary' | 'icon';
  size?: 'xs' | 'sm';
  className?: string;
  ariaLabel?: string;
  disabled?: boolean;
}

/** Shared accessible CopyButton with Clipboard API + execCommand fallback, checkmark feedback, toast hook, and aria-live. */
export function CopyButton({
  value,
  label = 'Copy',
  copiedLabel = 'Copied',
  toastText,
  onCopied,
  variant = 'default',
  size = 'xs',
  className = '',
  ariaLabel,
  disabled = false,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const [liveMsg, setLiveMsg] = useState('');
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleClick = async () => {
    if (disabled) return;
    const text = typeof value === 'function' ? value() : value;
    const ok = await copyText(text);
    if (ok) {
      setCopied(true);
      const msg = toastText || `${label} — copied to clipboard`;
      setLiveMsg(msg);
      onCopied?.(msg);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        setLiveMsg('');
      }, 1800);
    } else {
      const failMsg = 'Clipboard blocked by browser — select text manually to copy.';
      setLiveMsg(failMsg);
      onCopied?.(failMsg);
    }
  };

  const sizeCls = size === 'sm' ? 'px-3 py-1.5 text-xs gap-1.5' : 'px-2 py-1 text-[11px] gap-1';
  const variantCls =
    variant === 'primary'
      ? 'bg-[var(--accent)] text-white border border-transparent hover:opacity-92'
      : variant === 'subtle'
        ? 'bg-transparent text-[var(--text-muted)] border border-transparent hover:text-[var(--text)] hover:bg-[var(--surface-2)]'
        : variant === 'icon'
          ? 'p-1.5 bg-transparent text-[var(--text-muted)] border border-transparent hover:text-[var(--text)] hover:bg-[var(--surface-2)]'
          : 'bg-[var(--surface)] text-[var(--text)] border border-[var(--border)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-2)]';

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        disabled={disabled}
        aria-label={ariaLabel || (variant === 'icon' ? label : undefined)}
        title={label}
        className={`inline-flex items-center justify-center rounded-[6px] font-medium whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-40 disabled:cursor-not-allowed ${
          variant === 'icon' ? '' : sizeCls
        } ${variantCls} ${className}`}
      >
        {copied ? (
          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
        ) : (
          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
        )}
        {variant !== 'icon' && <span>{copied ? copiedLabel : label}</span>}
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {liveMsg}
      </span>
    </>
  );
}
