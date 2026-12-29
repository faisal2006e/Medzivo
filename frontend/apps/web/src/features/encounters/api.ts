import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type { ClinicalTemplateDto, EncounterDto, SaveEncounterRequest } from '@/types/api';

export function useEncounter(id: number | null) {
  return useQuery({
    queryKey: queryKeys.encounters.detail(id ?? 0),
    queryFn: ({ signal }) => apiGet<EncounterDto>(API.ENCOUNTERS.DETAIL(id!), undefined, signal),
    enabled: id !== null,
  });
}

/** The templates a consultation may be written with. */
export function useTemplatesInUse(enabled = true) {
  return useQuery({
    queryKey: queryKeys.templates.inUse(),
    queryFn: ({ signal }) => apiGet<ClinicalTemplateDto[]>(API.TEMPLATES.IN_USE, undefined, signal),
    staleTime: 300_000,
    enabled,
  });
}

/** The parts of a consultation's notes, in the order they are written (spec §5). `amend` are what a signed one may correct. */
export const SECTIONS = [
  'chiefComplaint',
  'symptoms',
  'historyOfPresentIllness',
  'pastHistory',
  'examination',
  'findings',
  'assessment',
  'treatmentPlan',
  'advice',
] as const;
export type Section = (typeof SECTIONS)[number];

export const sectionMax = (section: Section) => (section === 'chiefComplaint' ? 1000 : 20_000);

export type Notes = Omit<SaveEncounterRequest, 'rowVersion' | 'templateValues'> & {
  /** The template's answers by field key. */
  templateValues: Record<string, string>;
};

function answers(json: string | null): Record<string, string> {
  if (!json) return {};
  try {
    const parsed: unknown = JSON.parse(json);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).map(([key, value]) => [key, value === null ? '' : String(value)]),
    );
  } catch {
    return {};
  }
}

export function notesOf(encounter: EncounterDto): Notes {
  return {
    chiefComplaint: encounter.chiefComplaint,
    symptoms: encounter.symptoms,
    historyOfPresentIllness: encounter.historyOfPresentIllness,
    pastHistory: encounter.pastHistory,
    examination: encounter.examination,
    findings: encounter.findings,
    assessment: encounter.assessment,
    treatmentPlan: encounter.treatmentPlan,
    advice: encounter.advice,
    doctorNotes: encounter.doctorNotes,
    followUpOn: encounter.followUpOn,
    templateId: encounter.templateId,
    templateValues: answers(encounter.templateValues),
    diagnoses: encounter.diagnoses,
  };
}

const text = (value: string | null) => (value && value.trim() !== '' ? value.trim() : null);

export function toSave(notes: Notes, rowVersion: string): SaveEncounterRequest {
  const filled = Object.entries(notes.templateValues).filter(([, value]) => value.trim() !== '');
  return {
    ...notes,
    ...(Object.fromEntries([...SECTIONS, 'doctorNotes' as const].map((key) => [key, text(notes[key])])) as Pick<
      SaveEncounterRequest,
      Section | 'doctorNotes'
    >),
    followUpOn: notes.followUpOn || null,
    templateValues: notes.templateId && filled.length > 0 ? JSON.stringify(Object.fromEntries(filled)) : null,
    rowVersion,
  };
}
