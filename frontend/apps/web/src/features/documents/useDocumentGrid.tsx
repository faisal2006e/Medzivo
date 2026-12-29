import { useMemo, useReducer, useState, type ReactNode } from 'react';
import type { Column, CustomContextMenuItem } from '@medicore/data-grid';
import { useTranslation } from 'react-i18next';
import { apiDelete, apiPost } from '@/api/client';
import { API } from '@/api/endpoints';
import {
  booleanBadgeColumn,
  codeColumn,
  dateTimeColumn,
  labelColumn,
  openColumn,
  rowMenuIcon,
  textColumn,
} from '@/components/grid/columns';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/toast';
import { useChange } from '@/features/clinical/change';
import { DOCUMENT_ACCESS, DOCUMENT_TYPES, labels } from '@/features/clinical/options';
import { FinalDialog, GiveDialog } from '@/features/clinical/RecordQuestion';
import { useAuth } from '@/hooks/useAuth';
import type { DocumentAccess, DocumentType } from '@/types/api';
import { P } from '@/types/permissions';
import { DocumentDialog } from './DocumentDialog';
import { useOpenDocument } from './useOpenDocument';

export interface DocumentRow {
  id: number;
  title: string;
  patientName: string;
  type: DocumentType;
  access: DocumentAccess;
  isVerified: boolean;
  isReleased: boolean;
}

const REQUIRED_FIELDS = ['id', 'title', 'patientName', 'type', 'access', 'isVerified', 'isReleased'];

/** The documents grid and what can be done to a row — the same on the list and on a patient's page. */
export function useDocumentGrid({ withPatient }: { withPatient: boolean }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const change = useChange();
  const opener = useOpenDocument();
  const [refreshToken, refresh] = useReducer((count: number) => count + 1, 0);
  const [editing, setEditing] = useState<DocumentRow | null>(null);
  const [deleting, setDeleting] = useState<DocumentRow | null>(null);
  const [asking, setAsking] = useState<{ row: DocumentRow; action: 'verify' | 'release' | 'withhold' } | null>(null);

  const show = opener.open;
  const columns = useMemo<Column[]>(
    () => [
      openColumn<DocumentRow>('title', t('documents.fields.title'), 245, (row) => void show(row.id)),
      labelColumn('type', t('documents.fields.type'), labels('documents.types', DOCUMENT_TYPES), 145),
      ...(withPatient
        ? [textColumn('patientName', t('fields.patient'), 185), codeColumn('patientCode', t('fields.recordNumber'), 110)]
        : []),
      dateTimeColumn('createdAt', t('documents.fields.added'), 165),
      booleanBadgeColumn('isVerified', t('documents.fields.verified'), { trueLabel: t('documents.verified') }, 105),
      booleanBadgeColumn('isReleased', t('fields.released'), { trueLabel: t('clinical.released') }, 145),
      // On a patient's own page there is room for who added it and who may open it.
      textColumn('uploadedBy', t('documents.fields.uploadedBy'), 150, { visible: !withPatient }),
      labelColumn('access', t('documents.fields.access'), labels('documents.accesses', DOCUMENT_ACCESS), 130, { visible: !withPatient }),
      textColumn('fileName', t('documents.fields.fileName'), 200, { visible: false }),
    ],
    [show, t, withPatient],
  );

  const mayRelease = can(P.Document.Release);
  const act = async (said: string) => {
    if (!asking) return;
    const done = await change.run(() => apiPost(API.DOCUMENTS.ACTION(asking.row.id, asking.action)), said);
    setAsking(null);
    if (done) refresh();
  };
  const rowMenuItems = useMemo<CustomContextMenuItem[]>(
    () =>
      mayRelease
        ? [
            {
              label: t('documents.verify'),
              icon: rowMenuIcon('checkCircle'),
              // Verifying it again would put this name over the one who did.
              hidden: (row: DocumentRow) => row.isVerified,
              onClick: (row: DocumentRow) => setAsking({ row, action: 'verify' }),
              dividerBefore: true,
            },
            {
              label: (row: DocumentRow) => t(row.isReleased ? 'clinical.takeBack' : 'clinical.release'),
              icon: (row: DocumentRow) => rowMenuIcon(row.isReleased ? 'lock' : 'userCheck'),
              onClick: (row: DocumentRow) =>
                row.isReleased
                  ? setAsking({ row, action: 'withhold' })
                  : // The server refuses this one: say why at once, instead of after a question.
                    row.access === 'restricted'
                    ? toast.warning(t('documents.restrictedNotGiven'))
                    : setAsking({ row, action: 'release' }),
            },
          ]
        : [],
    [mayRelease, t, toast],
  );
  const question = asking
    ? {
        of: 'document' as const,
        patient: asking.row.patientName,
        record: asking.row.title,
        pending: change.busy,
        onClose: () => setAsking(null),
      }
    : null;

  const dialogs: ReactNode = (
    <>
      {editing ? <DocumentDialog document={editing} onClose={() => setEditing(null)} onSaved={refresh} /> : null}
      {question && asking?.action === 'verify' ? (
        <FinalDialog {...question} onConfirm={() => void act(t('documents.verifiedDone'))} />
      ) : null}
      {question && asking && asking.action !== 'verify' ? (
        <GiveDialog
          {...question}
          back={asking.action === 'withhold'}
          onConfirm={() => void act(t(asking.action === 'withhold' ? 'clinical.withheldDone' : 'clinical.releasedDone'))}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          title={t('documents.deleteTitle', { name: deleting.title })}
          description={t('documents.deleteBody')}
          confirmLabel={t('common.delete')}
          pending={change.busy}
          onClose={() => setDeleting(null)}
          onConfirm={() =>
            void change
              .run(async () => {
                await apiDelete(API.DOCUMENTS.DETAIL(deleting.id));
                return true;
              }, t('documents.deleted'))
              .then((done) => {
                setDeleting(null);
                if (done) refresh();
              })
          }
        />
      ) : null}
    </>
  );

  return {
    refresh,
    dialogs,
    grid: {
      gridId: 'documents',
      apiUrl: API.DOCUMENTS.LIST,
      columns,
      requiredFields: REQUIRED_FIELDS,
      refreshToken,
      rowMenuItems,
      exportFilename: 'documents',
      onOpen: (row: DocumentRow) => void opener.open(row.id),
      ...(can(P.Document.Upload) ? { onEdit: setEditing } : {}),
      ...(can(P.Document.Delete) ? { onDelete: setDeleting } : {}),
    },
  };
}
