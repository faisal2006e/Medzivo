import type { Column } from '@medicore/data-grid';
import type { TFunction } from 'i18next';
import {
  booleanBadgeColumn,
  codeColumn,
  dateColumn,
  dateTimeColumn,
  recordColumn,
  textColumn,
} from '@/components/grid/columns';
import { routePath } from '@/routes/access';
import type { EmployeeListRow } from './types';

/**
 * The `employees` grid — the fields of `EmployeeListRow` (docs/11 §4). The name opens the record,
 * for those who may edit it.
 */
export function employeeColumns(t: TFunction, mayManage: boolean): Column[] {
  const name = t('employees.columns.fullName');
  return [
    mayManage
      ? recordColumn<EmployeeListRow>('fullName', name, 210, (row) =>
          routePath('employeeEdit', { id: row.id }),
        )
      : textColumn('fullName', name, 190),
    codeColumn('code', t('employees.columns.code'), 110),
    textColumn('designation', t('employees.columns.designation'), 150),
    booleanBadgeColumn(
      'isActive',
      t('employees.columns.status'),
      { trueLabel: t('common.active'), falseLabel: t('common.inactive'), usual: true },
      100,
    ),
    textColumn('phone', t('employees.columns.phone'), 140),
    textColumn('branchName', t('employees.columns.branch'), 144),
    dateColumn('hireDate', t('employees.columns.hireDate'), 130),
    codeColumn('username', t('employees.columns.user'), 120),
    textColumn('email', t('employees.columns.email'), 210, { visible: false }),
    dateTimeColumn('createdAt', t('employees.columns.createdAt'), 165, { visible: false }),
  ];
}
