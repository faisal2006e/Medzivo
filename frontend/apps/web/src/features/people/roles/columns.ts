import type { Column } from '@medicore/data-grid';
import type { TFunction } from 'i18next';
import {
  booleanBadgeColumn,
  dateTimeColumn,
  numberColumn,
  recordColumn,
  textColumn,
} from '@/components/grid/columns';
import { routePath } from '@/routes/access';
import type { RoleListRow } from './types';

/** The `roles` grid — the fields of `RoleListRow` (docs/11 §3). */
export function roleColumns(t: TFunction): Column[] {
  return [
    recordColumn<RoleListRow>('name', t('roles.columns.name'), 200, (row) =>
      routePath('roleView', { id: row.id }),
    ),
    textColumn('description', t('roles.columns.description'), 430),
    booleanBadgeColumn('isSystem', t('roles.columns.type'), {
      trueLabel: t('roles.system'),
      trueTone: 'neutral',
    }),
    numberColumn('userCount', t('roles.columns.users'), 90),
    numberColumn('permissionCount', t('roles.columns.permissions'), 120),
    dateTimeColumn('createdAt', t('roles.columns.createdAt'), 165, { visible: false }),
  ];
}
