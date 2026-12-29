import { useTranslation } from 'react-i18next';
import { Button, IconButton } from '@/components/ui/Button';
import { Section } from '@/components/ui/Card';
import { DateField } from '@/components/ui/DateField';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { statusLabel } from '../../cells';
import {
  operatorsFor,
  takesNoValue,
  VOCABULARY_VALUES,
  type BlueprintFilter,
  type ReportBlueprint,
  type ReportFieldDto,
  type ReportSourceDto,
} from '../types';

/** The conditions: a field, a condition and a value, which are the grid's own operators in words. */
export function FilterRows({
  source,
  filters,
  onChange,
}: {
  source: ReportSourceDto;
  filters: BlueprintFilter[];
  onChange: (patch: Partial<ReportBlueprint>) => void;
}) {
  const { t } = useTranslation();
  const fields = new Map(source.fields.map((field) => [field.key, field]));

  const set = (index: number, filter: BlueprintFilter) =>
    onChange({ filters: filters.map((one, at) => (at === index ? filter : one)) });

  return (
    <Section title={t('reports.builder.filters')} hint={t('reports.builder.filtersHint')}>
      {filters.length > 0 ? (
        <ul className="mb-3 divide-y divide-rule-subtle border-y border-rule">
          {filters.map((filter, index) => {
            const field = fields.get(filter.field) ?? null;
            return (
              <li key={`${filter.field}-${index}`} className="space-y-2 py-3">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <Select
                      value={filter.field}
                      aria-label={t('reports.builder.filterField')}
                      onChange={(value) => set(index, { ...filter, field: value, operator: 'equals' })}
                      options={source.fields.map((one) => ({ value: one.key, label: one.label }))}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <Select
                      searchable={false}
                      value={filter.operator}
                      aria-label={t('reports.builder.filterOperator')}
                      onChange={(value) => set(index, { ...filter, operator: value })}
                      options={(field === null ? [] : operatorsFor(field)).map((operator) => ({
                        value: operator,
                        label: t(`reports.builder.operators.${operator}`),
                      }))}
                    />
                  </div>
                  <IconButton
                    icon="close"
                    label={t('reports.builder.removeFilter')}
                    onClick={() => onChange({ filters: filters.filter((_, at) => at !== index) })}
                  />
                </div>
                {takesNoValue(filter.operator) ? null : (
                  <div className="flex items-center gap-2 pe-10">
                    <FilterValue
                      field={field}
                      operator={filter.operator}
                      label={t('reports.builder.filterValue')}
                      value={filter.value ?? ''}
                      onChange={(value) => set(index, { ...filter, value })}
                    />
                    {filter.operator === 'between' ? (
                      <>
                        <span className="text-sm text-graphite-600">{t('common.and').trim()}</span>
                        <FilterValue
                          field={field}
                          operator={filter.operator}
                          label={t('reports.builder.filterValueTo')}
                          value={filter.valueTo ?? ''}
                          onChange={(valueTo) => set(index, { ...filter, valueTo })}
                        />
                      </>
                    ) : null}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      <Button
        size="sm"
        icon="plus"
        onClick={() =>
          onChange({
            filters: [
              ...filters,
              { field: source.fields[0]?.key ?? '', operator: 'equals', value: '' },
            ],
          })
        }
      >
        {t('reports.builder.addFilter')}
      </Button>
    </Section>
  );
}

/** A date is picked, a status chosen from its own words, anything else typed. */
function FilterValue({
  field,
  operator,
  label,
  value,
  onChange,
}: {
  field: ReportFieldDto | null;
  operator: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const words = field?.vocabulary ? VOCABULARY_VALUES[field.vocabulary] : undefined;
  if (words && (operator === 'equals' || operator === 'notEquals')) {
    const known = words.find((word) => word.toLowerCase() === value.toLowerCase());
    return (
      <div className="min-w-0 flex-1">
        <Select
          searchable={false}
          aria-label={label}
          value={known ?? ''}
          onChange={onChange}
          options={words.map((word) => ({
            value: word,
            label: statusLabel(field?.vocabulary ?? null, word),
          }))}
        />
      </div>
    );
  }

  if (field?.type === 'date' || field?.type === 'datetime') {
    return (
      <div className="w-40">
        <DateField aria-label={label} value={value} onChange={onChange} />
      </div>
    );
  }

  return (
    <div className="min-w-0 flex-1">
      <Input
        value={value}
        aria-label={label}
        inputMode={field?.isNumber ? 'decimal' : undefined}
        onChange={onChange}
      />
    </div>
  );
}
