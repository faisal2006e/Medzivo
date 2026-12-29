import { initials } from '@/utils/text';

/** A patient's photo, or their initials. */
export function Avatar({ name, url, size = 56 }: { name: string; url: string | null; size?: number }) {
  if (url)
    return (
      <img
        src={url}
        alt=""
        width={size}
        height={size}
        className="shrink-0 rounded-full object-cover"
        style={{ width: size, height: size }}
      />
    );
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center rounded-full bg-graphite-100 font-medium text-graphite-600 ${
        size >= 48 ? 'text-md' : 'text-xs'
      }`}
      // The size is the caller's, so it is a number and not a class.
      style={{ width: size, height: size }}
    >
      {initials(name)}
    </span>
  );
}
