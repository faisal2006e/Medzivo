import { translateKey } from '@/i18n';
import { ROUTES } from '@/routes/access';

/** One condition on a grid column, as the grid keeps it in the address. */
type Condition = [operator: 'equals' | 'notEquals' | 'lessThanOrEqual' | 'blank', value?: string];

/**
 * A list opened on exactly the rows a figure counted: the column filters go in the address, where the
 * grid reads them, shows them in its header and lets the reader clear them.
 */
function rows(
  path: string,
  gridId: string,
  columns: Record<string, Condition[]>,
  params: Record<string, string> = {},
): string {
  const search = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== ''));
  for (const [field, conditions] of Object.entries(columns)) {
    search.set(
      `filter_${gridId}_${field}`,
      JSON.stringify({
        conditions: conditions.map(([operator, value = '']) => ({ operator, value })),
        logic: 'AND',
      }),
    );
  }
  return `${path}?${search}`;
}

/**
 * Where each line of the dashboard leads. A status is given in the words the list uses: its filter tag
 * shows them, and the column turns them back into its own value. The conditions are the ones
 * `DashboardService` counts by.
 */
export function workLinks(today: string, branchId: string) {
  return {
    appointments: rows(
      ROUTES.appointments.path,
      'appointments',
      { status: [['notEquals', translateKey('appointments.statuses.cancelled')]] },
      { when: 'today', branchId },
    ),
    waiting: rows(
      ROUTES.appointments.path,
      'appointments',
      { status: [['equals', translateKey('appointments.statuses.checkedIn')]] },
      { when: 'today', branchId },
    ),
    unsigned: rows(
      ROUTES.encounters.path,
      'encounters',
      {
        signedAt: [['blank']],
        status: [['notEquals', translateKey('encounters.statuses.cancelled')]],
      },
      { branchId },
    ),
    followUps: rows(
      ROUTES.followUps.path,
      'follow-ups',
      {
        dueOn: [['lessThanOrEqual', today]],
        status: [
          ['notEquals', translateKey('followUps.statuses.completed')],
          ['notEquals', translateKey('followUps.statuses.cancelled')],
        ],
      },
      { branchId },
    ),
    openTests: rows(
      ROUTES.labOrders.path,
      'lab-orders',
      {
        verifiedAt: [['blank']],
        status: [['notEquals', translateKey('labOrders.statuses.cancelled')]],
      },
      { branchId },
    ),
    toVerify: rows(
      ROUTES.labOrders.path,
      'lab-orders',
      { status: [['equals', translateKey('labOrders.statuses.resultEntered')]] },
      { branchId },
    ),
  };
}
