/** What stands before a name and is no part of it. */
const TITLES = /^(dr|prof|mr|mrs|ms|miss|engr|hakim)$/i;

/** "Ayesha Khan" → "AK"; "Dr. Sara Khan" → "SK"; "admin" → "A"; blank → "?". */
export function initials(name: string | null | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  // "Prof. Dr. Sara Khan" has two; a name that is nothing but a title keeps it.
  const start = words.findIndex((word) => !TITLES.test(word.replace(/\.$/, '')));
  const parts = start > 0 ? words.slice(start) : words;
  if (parts.length === 0) return '?';
  const first = parts[0]!.charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1]!.charAt(0) : '';
  return `${first}${last}`.toUpperCase();
}
