import { createElement, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { API } from '@/api/endpoints';
import {
  booleanBadgeColumn,
  codeColumn,
  dateTimeColumn,
  flaggedSearch,
  numberColumn,
  recordColumn,
  statusColumn,
  textColumn,
} from '@/components/grid/columns';
import { LAB_ORDER_STATUSES, statusSet } from '@/features/clinical/statuses';
import { routePath } from '@/routes/access';
import type { LabOrderStatus } from '@/types/api';
import { OutOfRangeCell, StatusCell, waiting } from './components/cells';

export const LAB_ORDERS_GRID = 'lab-orders';
const REQUIRED_FIELDS = ['id', 'status', 'isUrgent'];

interface LabOrderRow {
  id: number;
  isUrgent: boolean;
}

export function useLabOrderGrid({ withPatient }: { withPatient: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const columns = useMemo(() => {
    const open = (row: LabOrderRow) => routePath('labOrderView', { id: row.id });
    const statuses = statusSet('labOrders.statuses', LAB_ORDER_STATUSES);
    const number = t('fields.number');
    const verified = dateTimeColumn('verifiedAt', t('labOrders.verifiedAt'), 175, { visible: !withPatient });
    return [
      ...(withPatient
        ? [
            recordColumn<LabOrderRow>('patientName', t('fields.patient'), 180, open),
            codeColumn('patientCode', t('fields.recordNumber'), 108),
          ]
        : [recordColumn<LabOrderRow>('number', number, 130, open)]),
      statusColumn('status', t('common.status'), statuses, 185, {
        cellRenderer: (status: LabOrderStatus, row?: LabOrderRow) =>
          createElement(StatusCell, {
            status,
            label: statuses[status]?.label ?? String(status ?? ''),
            tone: statuses[status]?.tone ?? 'neutral',
            urgent: row?.isUrgent ? t('labOrders.urgent') : null,
          }),
        exportText: (status: LabOrderStatus, row?: LabOrderRow) => {
          const label = statuses[status]?.label ?? String(status);
          return row?.isUrgent && waiting(status) ? `${label}, ${t('labOrders.urgent')}` : label;
        },
        searchFilters: flaggedSearch('status', statuses, { field: 'isUrgent', word: t('labOrders.urgent') }),
      }),
      dateTimeColumn('requestedAt', t('labOrders.requestedAt'), 165),
      textColumn('doctorName', t('fields.doctor'), 145),
      numberColumn('tests', t('labOrders.tests'), 80),
      numberColumn('flagged', t('labOrders.outOfRange'), 125, {
        cellRenderer: (count: number | null) => createElement(OutOfRangeCell, { count: count ?? 0 }),
      }),
      withPatient ? codeColumn('number', number, 115) : verified,
      booleanBadgeColumn('isUrgent', t('labOrders.urgent'), { trueLabel: t('labOrders.urgent'), trueTone: 'ink' }, 95, { visible: false }),
      textColumn('laboratory', t('labOrders.laboratory'), 150, { visible: false }),
      ...(withPatient ? [verified] : []),
    ];
  }, [t, withPatient]);
  return {
    gridId: LAB_ORDERS_GRID,
    apiUrl: API.LAB_ORDERS.LIST,
    columns,
    requiredFields: REQUIRED_FIELDS,
    exportFilename: 'lab-orders',
    onOpen: (row: { id: number }) => navigate(routePath('labOrderView', { id: row.id })),
  };
}
