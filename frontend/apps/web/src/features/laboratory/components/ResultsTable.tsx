import type { KeyboardEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { IconButton } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Table, Td, Th } from '@/components/ui/Table';
import type { LabItemDto } from '@/types/api';

export interface ResultLine {
  result: string;
  notes: string;
}

export function rangeText(item: Pick<LabItemDto, 'rangeLow' | 'rangeHigh' | 'rangeText'>): string {
  if (item.rangeText) return item.rangeText;
  const low = item.rangeLow === null ? null : String(Number(item.rangeLow));
  const high = item.rangeHigh === null ? null : String(Number(item.rangeHigh));
  if (low !== null && high !== null) return `${low} – ${high}`;
  if (low !== null) return `≥ ${low}`;
  return high !== null ? `≤ ${high}` : '';
}

/** Low, high or neither. The mark belongs to the figure it was given for, not to the one being typed over it. */
export const flagOf = (item: LabItemDto, line: ResultLine | undefined, entering: boolean) =>
  !entering || line?.result === (item.result ?? '') ? item.flag : null;

/** Low or high, in words beside the figure: the one thing on the page that may be red. */
export function Flag({ flag }: { flag: string | null }) {
  const { t } = useTranslation();
  return flag ? (
    <span className="font-semibold text-strike-700">{t(`labOrders.flags.${flag as 'low'}`)}</span>
  ) : null;
}

/** Enter goes down the results, as in a spreadsheet, and from the last one to the Save button. */
function goDown(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
  event.preventDefault();
  const form = event.currentTarget.closest('[data-results]');
  const row = event.currentTarget.closest('tr')?.nextElementSibling;
  (
    row?.querySelector<HTMLElement>('[data-result]') ??
    form?.querySelector<HTMLElement>('[data-save]:not([disabled])')
  )?.focus();
}

/**
 * What was asked for and what was found, a line for each test: typed in while the sample is being
 * worked on, read afterwards. On a phone each test becomes a short block of its own.
 */
export function ResultsTable({
  items,
  lines,
  entering,
  onWrite,
  onTrend,
}: {
  items: LabItemDto[];
  /** What is being typed, by the item's id. */
  lines: Record<number, ResultLine>;
  entering: boolean;
  onWrite: (item: LabItemDto, over: Partial<ResultLine>) => void;
  onTrend: (item: LabItemDto) => void;
}) {
  const { t } = useTranslation();
  const head = (key: 'test' | 'result' | 'range' | 'remarks', className = '') => (
    <Th className={className}>{t(`labOrders.columns.${key}`)}</Th>
  );
  // Words beside a field start level with what is typed in it, on however many lines they run.
  const beside = entering ? 'md:block md:py-2' : '';
  return (
    <Table className="max-md:overflow-visible">
      <thead className="max-md:hidden">
        <tr>
          {head('test', 'w-3/10')}
          {head('result', 'w-1/4')}
          {head('range')}
          {head('remarks', 'w-3/10')}
          <Th className="w-px">
            <span className="sr-only">{t('labOrders.trend')}</span>
          </Th>
        </tr>
      </thead>
      <tbody>
        {items.map((item) => {
          const line = lines[item.id];
          const range = rangeText(item);
          const flag = flagOf(item, line, entering);
          const measured = item.unit !== null || item.rangeLow !== null || item.rangeHigh !== null;
          // Only a figure has others before it to be compared with; an X-ray has none.
          const counted = measured || (item.result !== null && /^\d+([.,]\d+)?$/.test(item.result.trim()));
          return (
            <tr
              key={item.id}
              className="max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-y-2 max-md:border-b max-md:border-rule-subtle max-sm:px-4 max-md:py-3 sm:max-md:px-5 last:max-md:border-0 md:last:[&>td]:border-0"
            >
              <Cell className="max-md:order-1">
                <span className={beside}>
                  <span className="font-medium text-ink">{item.testName}</span>
                  {item.testName.includes(item.testCode) ? null : (
                    <span className="ms-2 text-xs text-graphite-500">{item.testCode}</span>
                  )}
                </span>
              </Cell>
              <Cell className="max-md:order-3 max-md:col-span-full">
                {entering ? (
                  <span className="flex items-center gap-2">
                    <span className={measured ? 'w-28 shrink-0' : 'min-w-44 flex-1'}>
                      <Input
                        data-result
                        aria-label={t('labOrders.resultOf', { name: item.testName })}
                        value={line?.result ?? ''}
                        maxLength={1000}
                        autoComplete="off"
                        className={flag ? 'font-semibold text-strike-700' : ''}
                        onKeyDown={goDown}
                        onChange={(result) => onWrite(item, { result })}
                      />
                    </span>
                    {item.unit ? (
                      <span className="whitespace-nowrap text-graphite-600">{item.unit}</span>
                    ) : null}
                    <Flag flag={flag} />
                  </span>
                ) : item.result === null ? null : (
                  <span className="whitespace-pre-wrap">
                    <span
                      className={`text-base tabular-nums ${flag ? 'font-semibold text-strike-700' : 'font-medium text-ink'}`}
                    >
                      {item.result}
                    </span>
                    {item.unit ? <span className="text-graphite-600"> {item.unit}</span> : null}
                    {flag ? (
                      <span className="ms-2.5">
                        <Flag flag={flag} />
                      </span>
                    ) : null}
                  </span>
                )}
              </Cell>
              <Cell className="text-graphite-600 max-md:order-4 max-md:col-span-full">
                {range ? (
                  <span className={beside}>
                    <span className="md:hidden">{t('labOrders.columns.range')}: </span>
                    {range}
                  </span>
                ) : null}
              </Cell>
              <Cell className="max-md:order-5 max-md:col-span-full">
                {entering ? (
                  <Input
                    aria-label={t('labOrders.remarksOf', { name: item.testName })}
                    placeholder={t('labOrders.columns.remarks')}
                    value={line?.notes ?? ''}
                    maxLength={1000}
                    autoComplete="off"
                    className="md:placeholder:text-transparent"
                    onKeyDown={goDown}
                    onChange={(notes) => onWrite(item, { notes })}
                  />
                ) : item.resultNotes ? (
                  <span className="whitespace-pre-wrap text-graphite-700">{item.resultNotes}</span>
                ) : null}
              </Cell>
              <Cell className={`max-md:order-2 max-md:-my-1.5 max-md:-me-2 ${entering ? 'md:py-2.5' : 'md:py-1'}`}>
                {counted ? (
                  <IconButton
                    icon="trend"
                    size="sm"
                    label={t('labOrders.trendOf', { name: item.testName })}
                    title={t('labOrders.trend')}
                    onClick={() => onTrend(item)}
                  />
                ) : null}
              </Cell>
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}

/** A cell that is a cell on a page and a line of the block on a phone. An empty one takes no room there. */
function Cell({ className, children }: { className: string; children: ReactNode }) {
  return (
    <Td
      className={`max-md:block max-md:border-0 max-md:p-0 max-md:first:ps-0 max-md:last:pe-0 max-md:empty:hidden ${className}`}
    >
      {children}
    </Td>
  );
}
