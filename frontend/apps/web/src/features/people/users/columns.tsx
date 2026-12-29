import type { Column } from '@medicore/data-grid';
import type { TFunction } from 'i18next';
import { Link } from 'react-router';
import { SupportBadge } from '@/components/SupportBadge';
import {
  booleanBadgeColumn,
  codeColumn,
  dateTimeColumn,
  textColumn,
} from '@/components/grid/columns';
import { StatusDot, UsualState } from '@/components/ui/Badge';
import { routePath } from '@/routes/access';
import type { UserListRow } from './types';

/**
 * The `users` grid — the fields of `UserListRow` (docs/11 §2). The name opens the account, for
 * those who may edit it. Status is one word: a running lockout replaces "Active", because it is
 * what the person reading the list has to act on.
 */
export function userColumns(t: TFunction, mayUpdate: boolean): Column[] {
  return [
    textColumn('fullName', t('users.columns.fullName'), 210, {
      cellRenderer: (value: unknown, row?: UserListRow) => {
        const name = String(value ?? '');
        // Medzivo Support is nobody's to edit: its badge instead of a link.
        if (row?.isSupport)
          return (
            <span className="inline-flex items-center gap-2 font-medium text-ink">
              {name}
              <SupportBadge />
            </span>
          );
        if (!row || !name || !mayUpdate) return name;
        return (
          <Link
            to={routePath('userEdit', { id: row.id })}
            className="font-medium text-ink hover:text-pen-700 hover:underline"
          >
            {name}
          </Link>
        );
      },
    }),
    codeColumn('username', t('users.columns.username'), 140),
    textColumn('roleName', t('users.columns.role'), 160),
    {
      field: 'isActive',
      headerName: t('users.columns.status'),
      width: 110,
      dataType: 'boolean',
      cellRenderer: (value: unknown, row?: UserListRow) => {
        if (value == null) return '';
        if (!value) return <StatusDot>{t('common.inactive')}</StatusDot>;
        return row?.isLockedOut ? (
          <StatusDot tone="strike">{t('users.status.locked')}</StatusDot>
        ) : (
          <UsualState>{t('common.active')}</UsualState>
        );
      },
      exportText: (value: unknown, row?: UserListRow) =>
        !value
          ? t('common.inactive')
          : row?.isLockedOut
            ? t('users.status.locked')
            : t('common.active'),
      booleanLabels: { true: t('common.active'), false: t('common.inactive') },
    },
    textColumn('employeeName', t('users.columns.employee'), 160),
    dateTimeColumn('lastLoginAt', t('users.columns.lastLogin'), 170),
    textColumn('email', t('users.columns.email'), 220, { visible: false }),
    booleanBadgeColumn(
      'isLockedOut',
      t('users.columns.locked'),
      { trueLabel: t('users.status.locked'), trueTone: 'strike' },
      100,
      { visible: false },
    ),
    dateTimeColumn('createdAt', t('users.columns.createdAt'), 165, { visible: false }),
  ];
}
