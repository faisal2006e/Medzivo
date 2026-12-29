import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { notesOf, toSave } from '@/features/encounters/api';
import type { EncounterDto } from '@/types/api';
import { useRecordDraft } from './useRecordDraft';

interface Note {
  text: string;
  rowVersion: string;
}

const setup = () =>
  renderHook(({ record }: { record: Note }) => useRecordDraft(record, ({ text }) => ({ text }), () => ({ text: '' })), {
    initialProps: { record: { text: 'Cough', rowVersion: 'a' } },
  });

it('has nothing to save once a letter is taken back', () => {
  const { result } = setup();
  act(() => result.current.change({ text: 'Coughx' }));
  expect(result.current.dirty).toBe(true);
  act(() => result.current.change({ text: 'Cough' }));
  expect(result.current.dirty).toBe(false);
});

it('has nothing to save in a consultation once an empty box is empty again', () => {
  const visit = { rowVersion: 'a', symptoms: null, templateId: 3, templateValues: null, diagnoses: [] } as unknown as EncounterDto;
  const { result } = renderHook(() =>
    useRecordDraft(visit, notesOf, () => notesOf(visit), (notes) => toSave(notes, '')),
  );
  act(() => result.current.change({ symptoms: 'x', templateValues: { general: 'x' } }));
  expect(result.current.dirty).toBe(true);
  act(() => result.current.change({ symptoms: '', templateValues: { general: '' } }));
  expect(result.current.dirty).toBe(false);
});

it('shows a newer record while nothing is typed, and keeps what is typed', () => {
  const { result, rerender } = setup();
  rerender({ record: { text: 'Fever', rowVersion: 'b' } });
  expect(result.current.draft.text).toBe('Fever');
  expect(result.current.version).toBe('b');

  act(() => result.current.change({ text: 'Fever and rash' }));
  rerender({ record: { text: 'Headache', rowVersion: 'c' } });
  expect(result.current.draft.text).toBe('Fever and rash');
  // Its old version goes with it: the server refuses to save over the newer one.
  expect(result.current.version).toBe('b');
});
