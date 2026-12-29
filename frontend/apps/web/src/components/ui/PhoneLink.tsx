/** A telephone number that a phone calls when it is tapped. One word, wherever the line breaks. */
export function PhoneLink({ number, className = '' }: { number: string; className?: string }) {
  return (
    <a
      href={`tel:${number.replace(/[^\d+]/g, '')}`}
      className={`whitespace-nowrap underline-offset-2 hover:underline pointer-coarse:-my-2.5 pointer-coarse:inline-block pointer-coarse:py-2.5 ${className}`}
    >
      {number}
    </a>
  );
}
