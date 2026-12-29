import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiDelete, apiGet, apiPost, apiPut, http } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type {
  ClinicSubscriptionDto,
  PaymentClaimDto,
  PlanRequestDto,
  BusinessSettings,
  ClinicStorageDto,
  DocumentSequenceDto,
  DocumentType,
  SaveFileStoreRequest,
  SecuritySettings,
  StorageTestResultDto,
  SupportSessionDto,
  UpdateDocumentSequenceRequest,
} from './types';

/** The typed settings groups the settings screens edit (docs/14 §3, docs/16 §5), by route name. */
export interface SettingGroups {
  business: BusinessSettings;
  security: SecuritySettings;
}

export type SettingGroup = keyof SettingGroups;

/** A group and its whole new value. */
export type SettingsGroupSave = {
  [G in SettingGroup]: { group: G; body: SettingGroups[G] };
}[SettingGroup];

/** The query of one settings group — for `useQuery` or `useQueries`. */
export function settingsGroupQuery<G extends SettingGroup>(group: G) {
  return {
    queryKey: queryKeys.settings.group(group),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      apiGet<SettingGroups[G]>(API.SETTINGS.GROUP(group), undefined, signal),
  };
}

/** One settings group (Settings.View). */
export function useSettingsGroup<G extends SettingGroup>(group: G, enabled = true) {
  return useQuery({ ...settingsGroupQuery(group), enabled });
}

/**
 * Saves one whole group (Settings.Update) — the server replaces it and
 * validates it as a whole.
 */
export function useSaveSettingsGroup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ group, body }: SettingsGroupSave) =>
      apiPut<SettingGroups[SettingGroup]>(API.SETTINGS.GROUP(group), body),
    onSuccess: (saved, { group }) => {
      queryClient.setQueryData(queryKeys.settings.group(group), saved);
    },
  });
}

/* ── The business logo and document numbering (docs/16 §5) ─────────────── */

function useAfterBusinessChange() {
  const queryClient = useQueryClient();
  return (business: BusinessSettings) => {
    queryClient.setQueryData(queryKeys.settings.group('business'), business);
    // The letter pads print the name, the address and the logo.
    return queryClient.invalidateQueries({ queryKey: queryKeys.print.all });
  };
}

/** JPEG, PNG or WebP up to 1 MB — the server recognises the image by its first bytes. */
export const LOGO_RULE = {
  types: ['image/jpeg', 'image/png', 'image/webp'],
  extensions: ['.jpg', '.jpeg', '.png', '.webp'],
  maxBytes: 1024 * 1024,
} as const;

export function useSetBusinessLogo() {
  const after = useAfterBusinessChange();
  return useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('file', file);
      return apiPost<BusinessSettings>(API.SETTINGS.LOGO, form, { timeout: 60_000 });
    },
    onSuccess: (business) => after(business),
  });
}

export function useRemoveBusinessLogo() {
  const after = useAfterBusinessChange();
  return useMutation({
    mutationFn: () => apiDelete<BusinessSettings>(API.SETTINGS.LOGO),
    onSuccess: (business) => after(business),
  });
}

/* ── Medzivo Support (docs/27) ─────────────────────────────────────────── */

/** Medzivo Support's visits to the clinic, newest first. */
export function useSupportSessions() {
  return useQuery({
    queryKey: queryKeys.settings.supportSessions(),
    queryFn: ({ signal }) =>
      apiGet<SupportSessionDto[]>(API.SUPPORT_SESSIONS.LIST, undefined, signal),
  });
}

/** Ends a visit: its link stops working and support is signed out at once. */
export function useEndSupportSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: number) =>
      apiPost<SupportSessionDto>(API.SUPPORT_SESSIONS.END(sessionId)),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.settings.supportSessions() }),
  });
}

/* ── Storage (docs/26 §5) ──────────────────────────────────────────────── */

/** Where the clinic's files are kept (Settings.View). */
export function useClinicStorage() {
  return useQuery({
    queryKey: queryKeys.settings.storage(),
    queryFn: ({ signal }) => apiGet<ClinicStorageDto>(API.SETTINGS.STORAGE, undefined, signal),
  });
}

/** Uses the clinic's own bucket — once a file written there reads back, which takes a moment. */
export function useSaveClinicStorage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SaveFileStoreRequest) =>
      apiPut<ClinicStorageDto>(API.SETTINGS.STORAGE, body, { timeout: 120_000 }),
    onSuccess: (saved) => queryClient.setQueryData(queryKeys.settings.storage(), saved),
  });
}

/** Hands new files back to Medzivo's storage; the ones in the clinic's bucket stay and are still found. */
export function useStopClinicStorage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiDelete<ClinicStorageDto>(API.SETTINGS.STORAGE),
    onSuccess: (saved) => queryClient.setQueryData(queryKeys.settings.storage(), saved),
  });
}

export function useTestClinicStorage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiPost<StorageTestResultDto>(API.SETTINGS.STORAGE_TEST, undefined, { timeout: 120_000 }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.settings.storage() }),
  });
}

/** Every document type's numbering (Settings.View). */
export function useDocumentSequences() {
  return useQuery({
    queryKey: queryKeys.settings.numbering(),
    queryFn: ({ signal }) =>
      apiGet<DocumentSequenceDto[]>(API.DOCUMENT_SEQUENCES.LIST, undefined, signal),
  });
}

export function useUpdateDocumentSequence() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      documentType,
      body,
    }: {
      documentType: DocumentType;
      body: UpdateDocumentSequenceRequest;
    }) => apiPut<DocumentSequenceDto>(API.DOCUMENT_SEQUENCES.DETAIL(documentType), body),
    onSuccess: (saved) =>
      queryClient.setQueryData<DocumentSequenceDto[]>(queryKeys.settings.numbering(), (current) =>
        current?.map((row) => (row.documentType === saved.documentType ? saved : row)),
      ),
  });
}

// ── The clinic's subscription ────────────────────────────────────

/** What the clinic is on, what it could move to, and whether it can pay for one here. */
export function useSubscription() {
  return useQuery({
    queryKey: queryKeys.settings.subscription(),
    queryFn: ({ signal }) => apiGet<ClinicSubscriptionDto>(API.SUBSCRIPTION.GET, undefined, signal),
  });
}

/** Asks Medzivo for a plan. One request waits at a time: asking again takes the first back. */
export function useAskForPlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { planId: number; note: string | null }) =>
      apiPost<PlanRequestDto>(API.SUBSCRIPTION.REQUEST, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.settings.subscription() }),
  });
}

export function useWithdrawPlanRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (requestId: number) => apiPost<void>(API.SUBSCRIPTION.WITHDRAW(requestId)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.settings.subscription() }),
  });
}

/**
 * The clinic says it has sent a bank transfer, with the slip. Nothing about the clinic changes until
 * Medzivo has checked its own statement and accepted it.
 */
export function useClaimTransfer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (claim: {
      planId: number;
      amount: string;
      paidOn: string;
      months: number;
      reference: string | null;
      note: string | null;
      file: File;
    }) => {
      const form = new FormData();
      form.append('planId', String(claim.planId));
      form.append('amount', claim.amount);
      form.append('paidOn', claim.paidOn);
      form.append('months', String(claim.months));
      if (claim.reference) form.append('reference', claim.reference);
      if (claim.note) form.append('note', claim.note);
      form.append('file', claim.file);
      return apiPost<PaymentClaimDto>(API.SUBSCRIPTION.TRANSFER, form);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.settings.subscription() }),
  });
}

/** The slip the clinic uploaded, read back through the API — it is never at a public address. */
export async function fetchTransferSlip(claimId: number): Promise<Blob> {
  const response = await http.get<Blob>(API.SUBSCRIPTION.SLIP(claimId), { responseType: 'blob' });
  return response.data;
}
