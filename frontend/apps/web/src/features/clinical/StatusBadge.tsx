import { Badge, statusTone } from '@/components/ui/Badge';
import { translateKey } from '@/i18n';

/** A record's status in words. `of` is the namespace that holds them: `encounters`, `labOrders`, … */
export function StatusBadge({ of, status }: { of: string; status: string }) {
  return (
    <Badge tone={statusTone(status)}>{translateKey(`${of}.statuses.${status}`)}</Badge>
  );
}
