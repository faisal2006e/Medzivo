/**
 * The emails a clinic designs (docs/33).
 *
 * A template is a list of blocks and a few choices about how the whole thing looks. The server
 * renders it — the designer never builds the HTML itself — so what the preview shows is the message
 * that will actually be sent.
 */

export type EmailTemplateKind = 'report';

export const TEMPLATE_KINDS: readonly EmailTemplateKind[] = ['report'];

export type EmailBlockKind =
  'heading' | 'text' | 'image' | 'button' | 'divider' | 'spacer' | 'lines' | 'figures';

/** What a person can drag in, in the order the palette offers them. */
export const BLOCK_KINDS: readonly EmailBlockKind[] = [
  'heading',
  'text',
  'lines',
  'figures',
  'button',
  'image',
  'divider',
  'spacer',
];

export type Align = 'left' | 'center' | 'right';

export interface EmailBlock {
  kind: EmailBlockKind;
  text?: string | null;
  /** Heading: 1–3. Spacer: pixels. */
  size?: number | null;
  align?: Align | null;
  url?: string | null;
  alt?: string | null;
  colour?: string | null;
  quiet?: boolean;
}

export interface EmailTemplateStyle {
  background: string;
  paper: string;
  ink: string;
  accent: string;
  width: number;
  font: string;
}

export interface EmailTemplateBody {
  subject: string;
  blocks: EmailBlock[];
  style: EmailTemplateStyle;
}

export interface MergeField {
  name: string;
  label: string;
  example: string;
}

export interface EmailTemplateKindDto {
  kind: EmailTemplateKind;
  fields: MergeField[];
}

export interface EmailTemplateDto {
  id: number;
  name: string;
  kind: EmailTemplateKind;
  subject: string;
  body: EmailTemplateBody;
  isDefault: boolean;
  isActive: boolean;
  createdAt: string;
  rowVersion: string;
}

export interface SaveEmailTemplateRequest {
  name: string;
  kind: EmailTemplateKind;
  body: EmailTemplateBody;
  isActive: boolean;
  rowVersion?: string | null;
}

export interface EmailPreviewDto {
  subject: string;
  html: string;
  text: string;
}

export const DEFAULT_STYLE: EmailTemplateStyle = {
  background: '#f4f5f7',
  paper: '#ffffff',
  ink: '#1a1b21',
  accent: '#2563eb',
  width: 600,
  font: 'Arial, Helvetica, sans-serif',
};

/** What a new block of each kind starts as — something that already looks like something. */
export function newBlock(kind: EmailBlockKind): EmailBlock {
  switch (kind) {
    case 'heading':
      return { kind, text: '{{clinic.name}}', size: 2, align: 'left' };
    case 'text':
      return { kind, text: '', align: 'left' };
    case 'button':
      return { kind, text: 'Open', url: 'https://', align: 'left' };
    case 'image':
      return { kind, url: 'https://', alt: '', align: 'center' };
    case 'spacer':
      return { kind, size: 16 };
    default:
      return { kind };
  }
}

/** A template a clinic has not touched yet: enough to send something sensible. */
export function startingBody(kind: EmailTemplateKind): EmailTemplateBody {
  const greeting: Record<EmailTemplateKind, EmailBlock[]> = {
    report: [
      { kind: 'heading', text: '{{report.name}}', size: 2 },
      { kind: 'text', text: '{{report.period}}', quiet: true },
      { kind: 'figures' },
      { kind: 'lines' },
    ],
  };

  const subject: Record<EmailTemplateKind, string> = {
    report: '{{report.name}} — {{report.period}}',
  };

  return { subject: subject[kind], blocks: greeting[kind], style: { ...DEFAULT_STYLE } };
}
