import { StatusDot, type Tone } from '@/components/ui/Badge';
import type { LabOrderStatus } from '@/types/api';

/** Urgent matters until the laboratory is done with the request. */
/** Somebody still waits for the results, so "urgent" still means something. */
export const waiting = (status: LabOrderStatus) =>
  status !== 'verified' && status !== 'released' && status !== 'cancelled';

/** Where a request is, and whether somebody is waiting for it. Urgent is a word in ink: red is kept for results. */
export function StatusCell({
  status,
  label,
  tone,
  urgent,
}: {
  status: LabOrderStatus;
  label: string;
  tone: Tone;
  /** The word for it, when the request is urgent. */
  urgent: string | null;
}) {
  return (
    <>
      <StatusDot tone={tone}>{label}</StatusDot>
      {urgent && waiting(status) ? (
        <span className="ms-2.5 font-semibold text-ink">{urgent}</span>
      ) : null}
    </>
  );
}

/** How many results are out of range; none is left out of sight, and still read out and exported. */
export function OutOfRangeCell({ count }: { count: number }) {
  return <span className={count > 0 ? 'font-semibold text-strike-700' : 'sr-only'}>{count}</span>;
}
