import { escapeHtml } from '@/features/printing/escapeHtml';

export interface PortalSlip {
  /** The clinic, so the slip still says what it is for at home. */
  clinic: string;
  title: string;
  rows: { label: string; value: string }[];
  hint: string;
  language: string;
  direction: 'ltr' | 'rtl';
}

/** A small plain page to hand to the patient: where to sign in, as whom, and with what. */
export function portalSlipHtml({ clinic, title, rows, hint, language, direction }: PortalSlip): string {
  return `<!doctype html>
<html lang="${escapeHtml(language)}" dir="${direction}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>
@page{margin:18mm}
body{margin:0;color:#111;background:#fff;font:11pt/1.5 'Segoe UI',Roboto,'Noto Sans',Arial,sans-serif}
main{max-width:110mm}
h1{margin:0 0 5mm;font-size:14pt;font-weight:600}
p{margin:0}
dl{margin:0 0 5mm;border-top:.2mm solid #999}
dl div{padding:2.5mm 0;border-bottom:.2mm solid #999}
dt{font-size:9pt}
dd{margin:0;font:13pt/1.4 Consolas,'Courier New',monospace;overflow-wrap:anywhere;unicode-bidi:plaintext}
</style>
</head>
<body><main>
<p>${escapeHtml(clinic)}</p>
<h1>${escapeHtml(title)}</h1>
<dl>${rows.map((row) => `<div><dt>${escapeHtml(row.label)}</dt><dd>${escapeHtml(row.value)}</dd></div>`).join('')}</dl>
<p>${escapeHtml(hint)}</p>
</main></body>
</html>`;
}
