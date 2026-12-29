import type { ClinicalTemplateDto, ClinicalTemplateKind, SaveClinicalTemplateRequest } from '@/types/api';

export const FIELD_TYPES = ['text', 'longText', 'number', 'date', 'yesno', 'choice'] as const;
export const MAX_SECTIONS = 20;
export const MAX_FIELDS = 50;

export interface FieldDraft {
  key: string;
  label: string;
  type: string;
  required: boolean;
  /** One option on each line. */
  options: string;
  unit: string;
}
export interface SectionDraft {
  key: string;
  title: string;
  fields: FieldDraft[];
}
export interface TemplateDraft {
  name: string;
  kind: ClinicalTemplateKind;
  speciality: string;
  isActive: boolean;
  sections: SectionDraft[];
}

/**
 * A new field's key: `f` and the first free number. Answers are kept by key, so a key is made once
 * and never follows the label — renaming a question keeps the answers already given to it.
 */
export function freeKey(prefix: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  let number = 1;
  while (used.has(`${prefix}${number}`)) number++;
  return `${prefix}${number}`;
}

const allFields = (draft: Pick<TemplateDraft, 'sections'>) => draft.sections.flatMap((section) => section.fields.map((field) => field.key));

export const newField = (draft: Pick<TemplateDraft, 'sections'>): FieldDraft => ({
  key: freeKey('f', allFields(draft)),
  label: '',
  type: 'text',
  required: false,
  options: '',
  unit: '',
});

export const newSection = (draft: Pick<TemplateDraft, 'sections'>): SectionDraft => ({
  key: freeKey('s', draft.sections.map((section) => section.key)),
  title: '',
  fields: [newField(draft)],
});

export const emptyTemplate = (): TemplateDraft => ({
  name: '',
  kind: 'consultation',
  speciality: '',
  isActive: true,
  sections: [newSection({ sections: [] })],
});

export const toDraft = (template: ClinicalTemplateDto): TemplateDraft => ({
  name: template.name,
  kind: template.kind,
  speciality: template.speciality ?? '',
  isActive: template.isActive,
  sections: template.sections.map((section) => ({
    key: section.key,
    title: section.title,
    fields: section.fields.map((field) => ({
      key: field.key,
      label: field.label,
      type: field.type,
      required: field.required,
      options: (field.options ?? []).join('\n'),
      unit: field.unit ?? '',
    })),
  })),
});

const optionsOf = (field: FieldDraft) => [...new Set(field.options.split('\n').map((option) => option.trim()).filter(Boolean))];

export type Problem = 'name' | 'sections' | 'title' | 'label' | 'options';

/**
 * What stops it being saved: the words of `templates.problems`, by where they belong. A section and
 * a question are known by their keys, in the order they stand on the page.
 */
export function problemsOf(draft: TemplateDraft): Record<string, Problem> {
  const found: Record<string, Problem> = {};
  if (!draft.name.trim()) found.name = 'name';
  if (draft.sections.length === 0) found.sections = 'sections';
  for (const section of draft.sections) {
    if (!section.title.trim() || section.fields.length === 0) found[`section.${section.key}`] = 'title';
    for (const field of section.fields) {
      if (!field.label.trim()) found[`label.${field.key}`] = 'label';
      if (field.type === 'choice' && optionsOf(field).length < 2) found[`options.${field.key}`] = 'options';
    }
  }
  return found;
}

export const toRequest = (draft: TemplateDraft): SaveClinicalTemplateRequest => ({
  name: draft.name.trim(),
  kind: draft.kind,
  speciality: draft.speciality.trim() || null,
  isActive: draft.isActive,
  sections: draft.sections.map((section) => ({
    key: section.key,
    title: section.title.trim(),
    fields: section.fields.map((field) => ({
      key: field.key,
      label: field.label.trim(),
      type: field.type,
      required: field.required,
      options: field.type === 'choice' ? optionsOf(field) : null,
      unit: field.type === 'number' ? field.unit.trim() || null : null,
    })),
  })),
});

/** The list with one of its items moved a place up or down. */
export function moved<T>(list: readonly T[], index: number, by: -1 | 1): T[] {
  const next = [...list];
  const [one] = next.splice(index, 1);
  next.splice(index + by, 0, one!);
  return next;
}
