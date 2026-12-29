import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Checkbox } from '@/components/ui/Checkbox';
import { Field } from '@/components/ui/Field';
import { Icon } from '@/components/ui/Icon';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import {
  aggregatesFor,
  type BlueprintColumn,
  type ReportAggregate,
  type ReportFieldDto,
  type ReportGrain,
} from '../types';

/**
 * One column of a report being built (docs/32 §4), on a line: its name, whether the rows are grouped
 * by it, and what happens to it when they are. Its heading, its sum and its totals are behind the
 * name, because most columns need none of them.
 *
 * The controls that cannot apply are not shown rather than disabled: a column the rows are grouped
 * by is not also combined, and nothing but a date has a month.
 */
export function ColumnRow({
  column,
  field,
  numbers,
  grouped,
  first,
  last,
  onChange,
  onMove,
  onRemove,
}: {
  column: BlueprintColumn;
  field: ReportFieldDto | null;
  /** The source's number fields, which a calculation may use. */
  numbers: ReportFieldDto[];
  grouped: boolean;
  first: boolean;
  last: boolean;
  onChange: (column: BlueprintColumn) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const detailsId = useId();
  // A calculation with nothing in it yet is a question waiting to be answered.
  const [open, setOpen] = useState(column.formula === '');
  const isDate = field?.type === 'date';
  const isNumber = column.formula != null || field?.isNumber === true;
  const canTotal =
    isNumber ||
    (column.aggregate != null && column.aggregate !== 'min' && column.aggregate !== 'max');
  const origin = column.formula == null ? (field?.label ?? column.field ?? column.key) : t('reports.builder.workedOut');
  const name = column.label || origin;

  return (
    <li className="py-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? detailsId : undefined}
          onClick={() => setOpen((value) => !value)}
          className="flex min-h-8 min-w-0 flex-1 basis-40 items-center gap-1.5 text-start text-sm font-medium text-ink hover:text-pen-700 pointer-coarse:min-h-10"
        >
          <Icon
            name={open ? 'chevronDown' : 'chevronRight'}
            size={16}
            className="shrink-0 text-graphite-500"
          />
          <span className="min-w-0">
            {name}
            {name === origin ? null : (
              <span className="ms-2 font-normal text-graphite-500">{origin}</span>
            )}
          </span>
        </button>

        <div className="flex items-center gap-2">
          {field?.groupable === true && column.formula == null ? (
            <Checkbox
              label={
                <>
                  {t('reports.builder.groupBy')} <span className="sr-only">{name}</span>
                </>
              }
              checked={column.group === true}
              onChange={(checked) =>
                onChange({
                  ...column,
                  group: checked,
                  aggregate: checked ? null : column.aggregate,
                  // Only a date has a day, a month or a year: the server refuses one on anything else.
                  grain: checked && isDate ? (column.grain ?? 'day') : null,
                })
              }
            />
          ) : null}

          {grouped && !column.group ? (
            <Select
              size="sm"
              searchable={false}
              aria-label={t('reports.builder.acrossRows', { name })}
              value={column.aggregate ?? ''}
              onChange={(value) =>
                onChange({ ...column, aggregate: (value || null) as ReportAggregate | null })
              }
              options={[
                { value: '', label: t('reports.builder.pickOne') },
                ...aggregatesFor(field).map((aggregate) => ({
                  value: aggregate,
                  label: t(`reports.builder.aggregates.${aggregate}`),
                })),
              ]}
            />
          ) : null}

          {column.group && isDate ? (
            <Select
              size="sm"
              searchable={false}
              aria-label={t('reports.builder.by', { name })}
              value={column.grain ?? 'day'}
              onChange={(value) => onChange({ ...column, grain: value as ReportGrain })}
              options={(['day', 'month', 'year'] as const).map((grain) => ({
                value: grain,
                label: t(`reports.builder.grains.${grain}`),
              }))}
            />
          ) : null}

          <ActionMenu
            label={t('reports.builder.columnActions', { name })}
            items={[
              {
                key: 'up',
                label: t('reports.builder.moveUp'),
                disabled: first,
                onSelect: () => onMove(-1),
              },
              {
                key: 'down',
                label: t('reports.builder.moveDown'),
                disabled: last,
                onSelect: () => onMove(1),
              },
              {
                key: 'remove',
                label: t('reports.builder.removeColumn'),
                danger: true,
                separated: true,
                onSelect: onRemove,
              },
            ]}
          />
        </div>
      </div>

      {open ? (
        <div id={detailsId} className="space-y-4 ps-5.5 pt-2 pb-3">
          {column.formula != null ? (
            <Field
              label={t('reports.builder.formula')}
              required
              hint={
                numbers.length > 0
                  ? t('reports.builder.formulaHint', {
                      fields: numbers.map(formulaName).join(', '),
                    })
                  : t('reports.builder.formulaNone')
              }
            >
              <Input
                value={column.formula}
                onChange={(value) => onChange({ ...column, formula: value })}
              />
            </Field>
          ) : null}
          <Field label={t('reports.builder.heading')}>
            <Input
              value={column.label ?? ''}
              placeholder={origin}
              onChange={(value) => onChange({ ...column, label: value === '' ? null : value })}
            />
          </Field>
          {canTotal && !column.group ? (
            <div className="space-y-2">
              <Checkbox
                label={t('reports.builder.total')}
                checked={column.total === true}
                onChange={(checked) => onChange({ ...column, total: checked })}
              />
              <Checkbox
                label={t('reports.builder.figure')}
                checked={column.figure === true}
                onChange={(checked) => onChange({ ...column, figure: checked })}
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** What is typed is the field's own key; where its label is another word, both are given. */
function formulaName(field: ReportFieldDto): string {
  return field.label.toLocaleLowerCase() === field.key.toLocaleLowerCase()
    ? field.key
    : `${field.key} (${field.label})`;
}
