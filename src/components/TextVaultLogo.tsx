import { useId } from 'react';

export interface TextVaultMarkProps {
  size?: number;
  monochrome?: boolean;
  appIcon?: boolean;
  className?: string;
}

/** Flat geometric hexagon vault mark where lines of text morph into a folded page corner. */
export function TextVaultMark({
  size = 32,
  monochrome = false,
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
            <stop offset="0%" stopColor="#4F46E5" />
            <stop offset="52%" stopColor="#7C3AED" />
            <stop offset="100%" stopColor="#22D3EE" />
          </linearGradient>
        </defs>
      )}
      {/* Symmetric rounded hexagon vault frame */}
      <path
        d="M32 6 L54.5 19 L54.5 45 L32 58 L9.5 45 L9.5 19 Z"
        fill="none"
        stroke={strokeColor}
        strokeWidth="4.4"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {/* Left text/code lines morphing into a clean folded page corner on the right */}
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
      {/* Three crisp horizontal lines representing pure text */}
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
        <rect x="0" y="0" width="64" height="64" rx="15" fill={monochrome ? '#0F172A' : '#0B0E14'} />
        <g transform="translate(6 6) scale(0.8125)" className={monochrome ? 'text-white' : ''}>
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

/** Primary horizontal TextVault brand lockup. */
export function TextVaultLogo({
  variant = 'horizontal',
  monochrome = false,
  className = '',
}: {
  variant?: 'horizontal' | 'stacked';
  monochrome?: boolean;
  className?: string;
}) {
  if (variant === 'stacked') {
    return (
      <div className={`inline-flex flex-col items-center gap-2 ${className}`}>
        <TextVaultMark size={48} monochrome={monochrome} />
        <span className="font-sans text-xl tracking-[-0.025em] leading-none whitespace-nowrap">
          <span className="font-medium">Text</span>
          <span className="font-bold">Vault</span>
        </span>
      </div>
    );
  }
  return (
    <span className={`inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 ${className}`}>
      <TextVaultMark size={30} monochrome={monochrome} />
      <span className="font-sans text-[19px] tracking-[-0.025em] leading-none">
        <span className="font-medium">Text</span>
        <span className="font-bold">Vault</span>
      </span>
    </span>
  );
}

/** Standalone clean SVG string generators for brand asset export. */
export function getBrandSvgSource(kind: 'horizontal' | 'stacked' | 'icon' | 'mono', surface: 'transparent' | 'light' | 'dark'): string {
  const bgRect =
    surface === 'transparent'
      ? ''
      : `<rect width="100%" height="100%" fill="${surface === 'dark' ? '#0B0E14' : '#FFFFFF'}" rx="16"/>`;
  const textFill = surface === 'dark' ? '#F8FAFC' : '#0F172A';
  const strokeRef = kind === 'mono' ? textFill : 'url(#tvg)';
  const defs =
    kind === 'mono'
      ? ''
      : `<defs><linearGradient id="tvg" x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#4F46E5"/><stop offset="52%" stop-color="#7C3AED"/><stop offset="100%" stop-color="#22D3EE"/></linearGradient></defs>`;
  const mark = `<g><path d="M32 6 L54.5 19 L54.5 45 L32 58 L9.5 45 L9.5 19 Z" fill="none" stroke="${strokeRef}" stroke-width="4.4" stroke-linejoin="round" stroke-linecap="round"/><path d="M20 22 H34 L44 31 V42 Q44 44 42 44 H22 Q20 44 20 42 Z" fill="none" stroke="${strokeRef}" stroke-width="3.6" stroke-linejoin="round" stroke-linecap="round"/><path d="M34 22 V31 H44" fill="none" stroke="${strokeRef}" stroke-width="3.4" stroke-linejoin="round" stroke-linecap="round"/><line x1="25" y1="30" x2="30" y2="30" stroke="${strokeRef}" stroke-width="3.2" stroke-linecap="round"/><line x1="25" y1="35.5" x2="38.5" y2="35.5" stroke="${strokeRef}" stroke-width="3.2" stroke-linecap="round"/><line x1="25" y1="40.2" x2="34" y2="40.2" stroke="${strokeRef}" stroke-width="2.8" stroke-linecap="round" opacity="0.65"/></g>`;

  if (kind === 'icon') {
    const iconBg = surface === 'transparent' ? '#0B0E14' : surface === 'light' ? '#FFFFFF' : '#0B0E14';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="512" height="512">${defs}<rect width="64" height="64" rx="15" fill="${iconBg}"/><g transform="translate(6 6) scale(0.8125)">${mark}</g></svg>`;
  }

  if (kind === 'stacked') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 140" width="440" height="280">${defs}${bgRect}<g transform="translate(78 16)">${mark}</g><text x="110" y="114" text-anchor="middle" font-family="Plus Jakarta Sans, -apple-system, sans-serif" font-size="28" letter-spacing="-0.7" fill="${textFill}"><tspan font-weight="500">Text</tspan><tspan font-weight="700">Vault</tspan></text></svg>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 68" width="480" height="136">${defs}${bgRect}<g transform="translate(10 2)">${mark}</g><text x="80" y="44" font-family="Plus Jakarta Sans, -apple-system, sans-serif" font-size="30" letter-spacing="-0.75" fill="${textFill}"><tspan font-weight="500">Text</tspan><tspan font-weight="700">Vault</tspan></text></svg>`;
}
