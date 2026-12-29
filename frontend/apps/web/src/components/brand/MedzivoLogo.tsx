import { useId } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * Medzivo's mark: a heartbeat that is also an M. Drawn as SVG, so it is sharp at any size and costs no
 * image request (a computer may be offline, and the CSP allows no other host). The same drawing as
 * brand/build.mjs, which makes the logo files and the icons under public/: change both.
 */
export function MedzivoMark({
  size = 32,
  colour,
  className = '',
}: {
  size?: number;
  /** One flat colour, for dark surfaces; otherwise the brand's blue into teal. */
  colour?: string;
  className?: string;
}) {
  // Gradient ids are document-wide: each mark on the page needs its own.
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      aria-hidden
      focusable="false"
      className={`shrink-0 ${className}`}
    >
      {colour ? null : (
        <defs>
          <linearGradient id={id} x1="8" y1="21" x2="92" y2="79" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#2563eb" />
            <stop offset="1" stopColor="#0db8a5" />
          </linearGradient>
        </defs>
      )}
      <path
        d="M8 65H20L34 21L50 79L66 21L80 65H92"
        stroke={colour ?? `url(#${id})`}
        strokeWidth="13"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );
}

/** The name as it is drawn in the logo: letters of its own, so no font is needed. */
const WORD =
  'M6.5 93.5V18l31 46l31-46V93.5M90.5 70h47a23.5 23.5 0 1 0-6.9 16.6M158.5 70a23.5 23.5 0 1 0 47 0a23.5 23.5 0 1 0-47 0M205.5 14V93.5M227.5 46.5h38l-38 47h38M286.5 46.5v47M305.5 46.5l23 47l23-47M368.5 70a23.5 23.5 0 1 0 47 0a23.5 23.5 0 1 0-47 0';

/**
 * The mark with the wordmark, and — where there is room — the line under it. `onDark` for navy
 * surfaces: the mark and wordmark turn white.
 */
export function MedzivoLogo({
  size = 32,
  tagline = false,
  onDark = false,
  className = '',
}: {
  size?: number;
  tagline?: boolean;
  onDark?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const height = Math.round(size * 0.72);
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <MedzivoMark size={size} colour={onDark ? '#ffffff' : undefined} />
      <span className="min-w-0 leading-none">
        <span className="sr-only">{t('app.name')}</span>
        <svg
          width={Math.round((height * 422) / 93)}
          height={height}
          viewBox="0 7 422 93"
          aria-hidden
          focusable="false"
          className={`block ${onDark ? 'text-white' : 'text-brand-navy'}`}
        >
          <path d={WORD} stroke="currentColor" strokeWidth="13" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <circle cx="286.5" cy="24" r="8.5" fill={onDark ? '#2dd4bf' : '#0db8a5'} />
        </svg>
        {tagline ? (
          <span
            className={`mt-1 block text-2xs font-medium whitespace-nowrap ${onDark ? 'text-brand-slate' : 'text-graphite-500'}`}
          >
            {t('app.tagline')}
          </span>
        ) : null}
      </span>
    </span>
  );
}
