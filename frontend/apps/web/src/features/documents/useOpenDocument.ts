import { useCallback, useState } from 'react';
import { apiPost } from '@/api/client';
import { API } from '@/api/endpoints';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import type { DocumentLinkDto } from '@/types/api';

/** Opens a file by an address that works for five minutes; asking for one is recorded (spec §9). */
export function useOpenDocument() {
  const report = useErrorReporter();
  const [opening, setOpening] = useState(false);
  const open = useCallback(async (id: number) => {
    setOpening(true);
    // Opened at once, inside the click, or the browser takes it for a pop-up.
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    try {
      const { url } = await apiPost<DocumentLinkDto>(API.DOCUMENTS.ACTION(id, 'link'));
      if (tab) tab.location.replace(new URL(url, window.location.origin).href);
      else window.location.assign(url);
    } catch (error) {
      tab?.close();
      report(error);
    } finally {
      setOpening(false);
    }
  }, [report]);
  return { open, opening };
}
