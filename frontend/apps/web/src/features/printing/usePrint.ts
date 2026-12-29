import { useState } from 'react';
import { apiGet } from '@/api/client';
import { API } from '@/api/endpoints';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import type { PrintDocumentDto } from '@/types/api';
import { currentLanguage } from './language';
import { pageHtml } from './pageHtml';
import { printHtml } from './printHtml';

export type PrintKind =
  | 'consultation'
  | 'prescription'
  | 'labRequest'
  | 'labReport'
  | 'patientSummary'
  | 'letter'
  | 'followUp';

/** Prints a record on its doctor's letter pad (the browser's dialog also saves it as a PDF). */
export function usePrint() {
  const report = useErrorReporter();
  const [printing, setPrinting] = useState(false);
  const print = async (kind: PrintKind, id: number) => {
    setPrinting(true);
    try {
      const document = await apiGet<PrintDocumentDto>(API.PRINT(kind, id));
      await printHtml(pageHtml(document, currentLanguage()));
    } catch (error) {
      report(error);
    } finally {
      setPrinting(false);
    }
  };
  return { print, printing };
}
