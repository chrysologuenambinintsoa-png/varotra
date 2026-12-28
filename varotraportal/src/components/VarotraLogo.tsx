interface VarotraLogoProps {
  className?: string;
  invert?: boolean;
}

export function VarotraLogo({ className = '', invert = false }: VarotraLogoProps) {
  return (
    <>
      <img
        src="/brand/Varotra_wordmark_blue.png"
        alt={invert ? '' : 'Varotra'}
        aria-hidden={invert}
        draggable={false}
        className={`h-auto w-auto max-h-7 shrink-0 object-contain ${invert ? 'hidden' : 'dark:hidden'} ${className}`}
      />
      <img
        src="/brand/Varotra_wordmark_white.png"
        alt={invert ? 'Varotra' : ''}
        aria-hidden={!invert}
        draggable={false}
        className={`h-auto w-auto max-h-7 shrink-0 object-contain ${invert ? 'block' : 'hidden dark:block'} ${className}`}
      />
    </>
  );
}
