import { useId } from 'react';

export interface TextVaultMarkProps {
  size?: number;
  monochrome?: boolean;
  appIcon?: boolean;
  className?: string;
}

/** Symmetric flat geometric hexagon vault mark with folded page corner and text lines. */
export function TextVaultMark({
  size = 24,
  monochrome = true,
  appIcon = false,
  className = '',
}: TextVaultMarkProps) {
  const gradId = `tv-grad-${useId().replace(/:/g, '')}`;
  const strokeColor = monochrome ? 'currentColor' : `url(#${gradId})`;

  const innerMark = (
    <>
      {!monochrome && (
        <defs>
          <linearGradient id={gradId} x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#2563EB" />
            <stop offset="100%" stopColor="#1D4ED8" />
          </linearGradient>
        </defs>
      )}
      <path
        d="M32 6 L54.5 19 L54.5 45 L32 58 L9.5 45 L9.5 19 Z"
        fill="none"
        stroke={strokeColor}
        strokeWidth="4.4"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <path
        d="M20 22 H34 L44 31 V42 Q44 44 42 44 H22 Q20 44 20 42 Z"
        fill="none"
        stroke={strokeColor}
        strokeWidth="3.6"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <path
        d="M34 22 V31 H44"
        fill="none"
        stroke={strokeColor}
        strokeWidth="3.4"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <line x1="25" y1="30" x2="30" y2="30" stroke={strokeColor} strokeWidth="3.2" strokeLinecap="round" />
      <line x1="25" y1="35.5" x2="38.5" y2="35.5" stroke={strokeColor} strokeWidth="3.2" strokeLinecap="round" />
      <line x1="25" y1="40.2" x2="34" y2="40.2" stroke={strokeColor} strokeWidth="2.8" strokeLinecap="round" opacity="0.65" />
    </>
  );

  if (appIcon) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        role="img"
        aria-label="TextVault app icon"
      >
        <rect x="0" y="0" width="64" height="64" rx="14" fill="#15171A" />
        <g transform="translate(6 6) scale(0.8125)" className="text-[#EDEDEF]">
          {innerMark}
        </g>
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {innerMark}
    </svg>
  );
}

/** Wordmark lockup using Fraunces for the brand name. */
export function TextVaultLogo({
  variant = 'horizontal',
  monochrome = true,
  className = '',
}: {
  variant?: 'horizontal' | 'stacked';
  monochrome?: boolean;
  className?: string;
}) {
  if (variant === 'stacked') {
    return (
      <div className={`inline-flex flex-col items-center gap-2 ${className}`}>
        <TextVaultMark size={44} monochrome={monochrome} />
        <span className="font-display text-lg font-semibold tracking-tight leading-none whitespace-nowrap">
          TextVault
        </span>
      </div>
    );
  }
  return (
    <span className={`inline-flex items-center gap-2 whitespace-nowrap shrink-0 ${className}`}>
      <TextVaultMark size={22} monochrome={monochrome} />
      <span className="font-display text-[17px] font-semibold tracking-tight leading-none">
        TextVault
      </span>
    </span>
  );
}

/** Standalone clean SVG export generator. */
export function getBrandSvgSource(kind: 'horizontal' | 'stacked' | 'icon' | 'mono', surface: 'transparent' | 'light' | 'dark'): string {
  const bgRect =
    surface === 'transparent'
      ? ''
      : `<rect width="100%" height="100%" fill="${surface === 'dark' ? '#0E0F11' : '#FFFFFF'}" rx="12"/>`;
  const textFill = surface === 'dark' ? '#EDEDEF' : '#151618';
  const strokeRef = kind === 'mono' ? textFill : surface === 'dark' ? '#3B82F6' : '#2563EB';
  const mark = `<g><path d="M32 6 L54.5 19 L54.5 45 L32 58 L9.5 45 L9.5 19 Z" fill="none" stroke="${strokeRef}" stroke-width="4.4" stroke-linejoin="round" stroke-linecap="round"/><path d="M20 22 H34 L44 31 V42 Q44 44 42 44 H22 Q20 44 20 42 Z" fill="none" stroke="${strokeRef}" stroke-width="3.6" stroke-linejoin="round" stroke-linecap="round"/><path d="M34 22 V31 H44" fill="none" stroke="${strokeRef}" stroke-width="3.4" stroke-linejoin="round" stroke-linecap="round"/><line x1="25" y1="30" x2="30" y2="30" stroke="${strokeRef}" stroke-width="3.2" stroke-linecap="round"/><line x1="25" y1="35.5" x2="38.5" y2="35.5" stroke="${strokeRef}" stroke-width="3.2" stroke-linecap="round"/><line x1="25" y1="40.2" x2="34" y2="40.2" stroke="${strokeRef}" stroke-width="2.8" stroke-linecap="round" opacity="0.65"/></g>`;

  if (kind === 'icon') {
    const iconBg = surface === 'light' ? '#FFFFFF' : '#15171A';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="512" height="512"><rect width="64" height="64" rx="14" fill="${iconBg}"/><g transform="translate(6 6) scale(0.8125)">${mark}</g></svg>`;
  }
  if (kind === 'stacked') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 140" width="440" height="280">${bgRect}<g transform="translate(78 16)">${mark}</g><text x="110" y="114" text-anchor="middle" font-family="Fraunces, Georgia, serif" font-size="28" font-weight="600" fill="${textFill}">TextVault</text></svg>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 68" width="480" height="136">${bgRect}<g transform="translate(10 2)">${mark}</g><text x="80" y="44" font-family="Fraunces, Georgia, serif" font-size="30" font-weight="600" fill="${textFill}">TextVault</text></svg>`;
}
