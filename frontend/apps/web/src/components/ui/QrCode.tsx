import { useEffect, useState } from 'react';
import { Spinner } from '@/components/ui/Spinner';

const QUIET_ZONE = 4;

/** A QR code as an SVG document: the dark modules as one path, with the quiet zone around them. */
function qrSvg(qrcode: typeof import('qrcode-generator'), text: string): string {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  let d = '';
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) d += `M${col} ${row}h1v1h-1z`;
    }
  }
  const box = count + QUIET_ZONE * 2;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-QUIET_ZONE} ${-QUIET_ZONE} ${box} ${box}" shape-rendering="crispEdges">` +
    `<rect x="${-QUIET_ZONE}" y="${-QUIET_ZONE}" width="${box}" height="${box}" fill="#ffffff"/>` +
    `<path d="${d}" fill="#0b0d12"/></svg>`
  );
}

/**
 * A QR code for an authenticator app to scan (the `otpauth://` address). Drawn in the browser —
 * the secret never goes to an image service — with the generator loaded only when a code is shown,
 * which is once per person.
 */
export function QrCode({
  text,
  label,
  size = 184,
}: {
  text: string;
  label: string;
  size?: number;
}) {
  const [drawn, setDrawn] = useState<{ text: string; src: string } | null>(null);

  useEffect(() => {
    let live = true;
    void import('qrcode-generator').then(({ default: qrcode }) => {
      if (live) {
        setDrawn({
          text,
          src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg(qrcode, text))}`,
        });
      }
    });
    return () => {
      live = false;
    };
  }, [text]);

  if (!drawn || drawn.text !== text) {
    return (
      <div className="grid place-items-center" style={{ width: size, height: size }}>
        <Spinner />
      </div>
    );
  }

  return (
    <img
      src={drawn.src}
      alt={label}
      width={size}
      height={size}
      className="rounded-md ring-1 ring-rule [image-rendering:pixelated]"
    />
  );
}
