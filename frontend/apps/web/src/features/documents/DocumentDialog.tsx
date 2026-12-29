import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiPost, apiPut } from '@/api/client';
import { API } from '@/api/endpoints';
import { formatBytes } from '@/api/files';
import { Button } from '@/components/ui/Button';
import { Field, type FieldControlProps } from '@/components/ui/Field';
import { useToast } from '@/components/ui/toast';
import { PATIENT_LOOKUP, useBranchField } from '@/features/clinical/branches';
import { useInvalidateClinical } from '@/features/clinical/change';
import { FieldsDialog, type FieldSpec } from '@/features/clinical/FieldsDialog';
import { choices, DOCUMENT_ACCESS, DOCUMENT_TYPES } from '@/features/clinical/options';
import { useAuth } from '@/hooks/useAuth';
import type { DocumentAccess, DocumentDto, DocumentType } from '@/types/api';
import { P } from '@/types/permissions';

const MAX_MB = 25;

/** Adds a file to a patient's record, or changes what one is called and who may open it. */
export function DocumentDialog({
  document,
  patientId = null,
  encounterId = null,
  labOrderId = null,
  onClose,
  onSaved,
}: {
  /** The document to describe; null uploads one. */
  document?: Pick<DocumentDto, 'id' | 'title' | 'type' | 'access'> | null;
  patientId?: number | null;
  encounterId?: number | null;
  labOrderId?: number | null;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const { can } = useAuth();
  const invalidate = useInvalidateClinical();
  const branch = useBranchField();
  const picker = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const mayRestrict = can(P.Document.Restricted);

  const fields = useMemo<FieldSpec[]>(
    () => [
      ...(!document && patientId === null
        ? [{ name: 'patientId', label: t('fields.patient'), kind: 'select' as const, required: true, source: PATIENT_LOOKUP }]
        : []),
      ...(!document && encounterId === null ? branch.field : []),
      { name: 'title', label: t('documents.fields.title'), required: true, max: 200 },
      { name: 'type', label: t('documents.fields.type'), kind: 'select', required: true, options: choices('documents.types', DOCUMENT_TYPES) },
      ...(mayRestrict
        ? [
            {
              name: 'access',
              label: t('documents.fields.access'),
              hint: t('documents.fields.accessHint'),
              kind: 'select' as const,
              required: true,
              options: choices('documents.accesses', DOCUMENT_ACCESS),
            },
          ]
        : []),
    ],
    [branch, document, encounterId, mayRestrict, patientId, t],
  );

  return (
    <FieldsDialog
      title={document ? t('documents.edit') : t('documents.add')}
      fields={fields}
      values={{
        patientId: patientId === null ? '' : String(patientId),
        branchId: branch.initial,
        title: document?.title ?? '',
        type: document?.type ?? '',
        access: document?.access ?? 'clinical',
      }}
      editing={document !== null}
      onClose={onClose}
      onSubmit={async (values) => {
        const described = {
          title: values.title.trim(),
          type: values.type as DocumentType,
          access: values.access as DocumentAccess,
        };
        if (document) await apiPut(API.DOCUMENTS.DETAIL(document.id), described);
        else {
          if (!file) {
            setProblem(t('documents.chooseFile'));
            return;
          }
          const form = new FormData();
          form.append('patientId', values.patientId);
          if (values.branchId) form.append('branchId', values.branchId);
          if (encounterId !== null) form.append('encounterId', String(encounterId));
          if (labOrderId !== null) form.append('labOrderId', String(labOrderId));
          for (const [key, value] of Object.entries(described)) form.append(key, value);
          form.append('file', file);
          await apiPost(API.DOCUMENTS.LIST, form, { timeout: 300_000 });
        }
        toast.success(document ? t('documents.saved') : t('documents.added'));
        void invalidate();
        onSaved?.();
        onClose();
      }}
    >
      {document ? null : (
        <>
          <input
            ref={picker}
            type="file"
            className="sr-only"
            tabIndex={-1}
            aria-label={t('documents.file')}
            accept=".pdf,.jpg,.jpeg,.png,.webp"
            onChange={(event) => {
              const chosen = event.target.files?.[0] ?? null;
              if (chosen && chosen.size > MAX_MB * 1024 * 1024) {
                setProblem(t('documents.tooLarge', { count: MAX_MB }));
                setFile(null);
              } else {
                setProblem(null);
                setFile(chosen);
              }
            }}
          />
          <Field
            label={t('documents.file')}
            required
            errors={problem ? [problem] : undefined}
            hint={t('documents.kindsHint', { count: MAX_MB })}
          >
            <Chosen file={file} onChoose={() => picker.current?.click()} />
          </Field>
        </>
      )}
    </FieldsDialog>
  );
}

/** The button that asks for a file, and beside it the one that was chosen. */
function Chosen({ file, onChoose, id, ...said }: FieldControlProps & { file: File | null; onChoose: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-3">
      <Button id={id} onClick={onChoose} aria-describedby={said['aria-describedby']} data-autofocus="">
        {t(file ? 'documents.change' : 'documents.choose')}
      </Button>
      {file ? (
        <span className="min-w-0 text-sm text-graphite-600">
          <span className="font-medium break-all text-ink">{file.name}</span> {formatBytes(file.size)}
        </span>
      ) : null}
    </div>
  );
}
