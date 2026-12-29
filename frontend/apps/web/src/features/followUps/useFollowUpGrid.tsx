import { useMemo, useReducer, useState } from 'react';
import type { Column } from '@medicore/data-grid';
import { useTranslation } from 'react-i18next';
import { API } from '@/api/endpoints';
import {
  booleanBadgeColumn,
  codeColumn,
  dateColumn,
  flaggedSearch,
  openColumn,
  statusColumn,
  textColumn,
} from '@/components/grid/columns';
import { StatusDot } from '@/components/ui/Badge';
import { FOLLOW_UP_STATUSES, statusSet } from '@/features/clinical/statuses';
import { FollowUpDialog } from './FollowUpDialog';
import { FollowUpDrawer } from './FollowUpDrawer';

const REQUIRED_FIELDS = ['id', 'status', 'isOverdue'];

interface FollowUpRow {
  id: number;
  isOverdue?: boolean;
}

/** Overdue is the one state that needs somebody, so it is the only one with a colour. */
const quiet = () =>
  Object.fromEntries(
    Object.entries(statusSet('followUps.statuses', FOLLOW_UP_STATUSES)).map(([value, { label }]) => [
      value,
      { label, tone: 'neutral' as const },
    ]),
  );

/** The follow-up grid with its dialogs. */
export function useFollowUpGrid() {
  const { t } = useTranslation();
  const [refreshToken, refresh] = useReducer((count: number) => count + 1, 0);
  const [openId, setOpenId] = useState<number | null>(null);
  const [planning, setPlanning] = useState(false);
  const columns = useMemo<Column[]>(() => {
    const statuses = quiet();
    const wordOf = (value: unknown) => statuses[String(value)]?.label ?? String(value);
    return [
      dateColumn('dueOn', t('followUps.dueOn'), 115),
      openColumn<FollowUpRow>('patientName', t('fields.patient'), 170, (row) => setOpenId(row.id)),
      statusColumn('status', t('common.status'), statuses, 145, {
        cellRenderer: (value: unknown, row?: FollowUpRow) => {
          if (value == null || value === '') return '';
          const status = wordOf(value);
          return row?.isOverdue ? (
            <StatusDot tone="strike">{t('followUps.overdueStatus', { status })}</StatusDot>
          ) : (
            <StatusDot>{status}</StatusDot>
          );
        },
        exportText: (value: unknown, row?: FollowUpRow) =>
          row?.isOverdue ? t('followUps.overdueStatus', { status: wordOf(value) }) : wordOf(value),
        searchFilters: flaggedSearch('status', statuses, { field: 'isOverdue', word: t('followUps.overdue') }),
      }),
      textColumn('patientPhone', t('fields.phone'), 145),
      textColumn('doctorName', t('fields.doctor'), 155),
      textColumn('goals', t('followUps.goals'), 185),
      textColumn('instructions', t('followUps.instructions'), 185),
      codeColumn('patientCode', t('fields.recordNumber'), 115, { visible: false }),
      booleanBadgeColumn('isOverdue', t('followUps.overdue'), { trueLabel: t('followUps.overdue'), trueTone: 'strike' }, 110, { visible: false }),
    ];
  }, [t]);
  return {
    plan: () => setPlanning(true),
    refresh,
    dialogs: (
      <>
        {openId !== null ? <FollowUpDrawer id={openId} onClose={() => setOpenId(null)} onChanged={refresh} /> : null}
        {planning ? <FollowUpDialog onClose={() => setPlanning(false)} onSaved={refresh} /> : null}
      </>
    ),
    grid: {
      gridId: 'follow-ups',
      apiUrl: API.FOLLOW_UPS.LIST,
      columns,
      requiredFields: REQUIRED_FIELDS,
      refreshToken,
      exportFilename: 'follow-ups',
      onOpen: (row: { id: number }) => setOpenId(row.id),
    },
  };
}
