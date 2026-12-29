import type { FollowUpStatus } from '@/types/api';

/** Still to happen: neither done nor cancelled. */
export const isOpen = (followUp: { status: FollowUpStatus }) =>
  followUp.status === 'planned' || followUp.status === 'booked';

/** How many days ago it should have happened; 0 while it is not late. Calendar dates, so no clock is involved. */
export function daysOverdue(followUp: { status: FollowUpStatus; dueOn: string }, today: string): number {
  if (!isOpen(followUp)) return 0;
  return Math.max(0, Math.round((Date.parse(today) - Date.parse(followUp.dueOn)) / 86_400_000));
}
