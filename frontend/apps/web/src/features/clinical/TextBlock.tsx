/** What a clinician wrote, with their own line breaks. */
export function TextBlock({ children }: { children: string }) {
  return (
    <p className="text-base leading-relaxed whitespace-pre-wrap text-ink">{children}</p>
  );
}
