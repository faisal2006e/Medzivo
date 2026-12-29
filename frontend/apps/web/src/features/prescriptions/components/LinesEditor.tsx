import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { apiGet } from '@/api/client';
import { API } from '@/api/endpoints';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Button, IconButton } from '@/components/ui/Button';
import { Icon } from '@/components/ui/Icon';
import { Input } from '@/components/ui/Input';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { Select } from '@/components/ui/Select';
import { choices, MEAL_TIMINGS } from '@/features/clinical/options';
import type { AllergyDto, MealTiming, MedicineDto, PrescriptionLine } from '@/types/api';
import type { LoadOptions } from '@/types/lookup';
import { allergiesTo } from '../allergies';
import { EMPTY_LINE, lineOf } from '../api';
import { changeLine } from '../urdu';

const FREQUENCIES = ['1-0-1', '1-1-1', '0-0-1', '1-0-0', '1-1-1-1', 'Every 4 hours', 'Every 6 hours', 'Every 8 hours', 'Once a week', 'When needed'];
const DURATIONS = ['3 days', '5 days', '7 days', '10 days', '14 days', '1 month', '3 months', 'Continue'];

/** How a medicine is taken, in the order it is said; each is a column where the sheet is wide enough. */
const HOW = ['dose', 'frequency', 'duration', 'quantity', 'meal'] as const;
type How = (typeof HOW)[number];
/** To read: the medicine stands in the sheet's margin, so it and the headings of the other parts line up. */
const COLUMNS = '@min-[50rem]:grid-cols-[10.5rem_minmax(0,1fr)] @min-[50rem]:gap-x-4';
const HOW_COLUMNS = '@2xl:grid-cols-[5fr_10.5fr_5fr_3.5fr_6.5fr]';
/**
 * To write: the same columns, and one for the buttons (`lines-wide`, styles/index.css). Fields take more
 * room than words, and under a finger their letters are larger: there the medicine stands over its fields.
 */
const WRITING = 'lines-wide:grid-cols-[10.5rem_minmax(0,1fr)_4.25rem] lines-wide:gap-x-4';
/** What is written in a row of fields; when to eat stands under it, beside the instructions. */
const FIELDS = ['dose', 'frequency', 'duration', 'quantity'] as const;
const FIELD_COLUMNS = '@2xl:grid-cols-[5fr_10fr_5.5fr_4fr]';
/** On a phone these have the row to themselves: "Once a day before breakfast" has to be read whole. */
const WHOLE_ROW = 'col-span-2 @2xl:col-span-1';

const HEADINGS = 'hidden border-b border-rule bg-frame px-5 py-2 text-xs font-medium text-graphite-600';

/** The names of the columns, once, over all the medicines. On a narrow sheet each answer names itself. */
function Headings({ names, className, columns }: { names: readonly How[]; className: string; columns: string }) {
  const { t } = useTranslation();
  return (
    <div aria-hidden className={`${HEADINGS} ${className}`}>
      <span>{t('prescriptions.fields.medicine')}</span>
      <div className={`grid gap-x-2 ${columns}`}>
        {names.map((name) => (
          <span key={name}>{t(`prescriptions.fields.${name}`)}</span>
        ))}
      </div>
    </div>
  );
}

/** The medicines of a prescription: found in the catalogue (or written), then how each is taken (spec §7). */
export function LinesEditor({
  lines,
  errors,
  allergies,
  urdu = false,
  onChange,
}: {
  lines: PrescriptionLine[];
  /** The server's objections by line. */
  errors: Record<number, string>;
  /** What the patient must not be given, said beside the medicine it concerns. */
  allergies: readonly AllergyDto[];
  /** Offer the instructions in Urdu too, as the doctor's letter pad asks. */
  urdu?: boolean;
  onChange: (lines: PrescriptionLine[]) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const list = useRef<HTMLOListElement>(null);
  const found = useRef(new Map<string, MedicineDto>());
  /** Where to go once a line just added is drawn: to its dose, or to its name when that is to be written. */
  const next = useRef<'dose' | 'medicineName' | null>(null);
  /** The last line went, and its button with it: on to the line before it, or to the search. */
  const lastRemoved = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  /** The line whose strength, form and route are open to change: a written medicine's, as it is added. */
  const [open, setOpen] = useState<number | null>(null);
  const find = useMemo<LoadOptions>(
    () => async (search, _page, signal) => {
      const medicines = await apiGet<MedicineDto[]>(API.MEDICINES.SEARCH, { search }, signal);
      for (const medicine of medicines) found.current.set(String(medicine.id), medicine);
      return {
        hasMore: false,
        items: medicines.map((medicine) => ({
          value: String(medicine.id),
          label: [medicine.name, medicine.strength].filter(Boolean).join(' '),
          hint: [medicine.genericName, medicine.form].filter(Boolean).join(' · '),
        })),
      };
    },
    [],
  );
  useEffect(() => {
    if (lastRemoved.current) {
      lastRemoved.current = false;
      root.current?.querySelector<HTMLElement>(lines.length > 0 ? 'li:last-child input[name="dose"]' : '[role="combobox"]')?.focus();
      return;
    }
    const name = next.current;
    if (!name) return;
    next.current = null;
    list.current?.querySelector<HTMLInputElement>(`li:last-child input[name="${name}"]`)?.focus();
  });

  const change = (index: number, over: Partial<PrescriptionLine>) =>
    onChange(lines.map((line, at) => (at === index ? changeLine(line, over, urdu) : line)));
  const put = (changed: PrescriptionLine[]) => {
    setOpen(null);
    onChange(changed);
  };
  const move = (index: number, by: -1 | 1) => {
    const moved = [...lines];
    const [line] = moved.splice(index, 1);
    moved.splice(index + by, 0, line!);
    put(moved);
  };
  const remove = (index: number) => {
    lastRemoved.current = index === lines.length - 1;
    put(lines.filter((_, at) => at !== index));
  };
  const add = (line: PrescriptionLine, then: 'dose' | 'medicineName') => {
    next.current = then;
    setOpen(then === 'medicineName' ? lines.length : null);
    onChange([...lines, line]);
  };
  return (
    <div ref={root}>
      <datalist id={`${id}-frequency`}>{FREQUENCIES.map((value) => <option key={value} value={value}>{value}</option>)}</datalist>
      <datalist id={`${id}-duration`}>{DURATIONS.map((value) => <option key={value} value={value}>{value}</option>)}</datalist>
      {lines.length > 0 ? (
        <Headings names={FIELDS} className={`lines-wide:grid ${WRITING}`} columns={FIELD_COLUMNS} />
      ) : null}
      <ol ref={list} className="divide-y divide-rule">
        {lines.map((line, index) => (
          <Line
            // A line has no id: its place in the prescription is who it is.
            // oxlint-disable-next-line react/no-array-index-key
            key={index}
            line={line}
            lists={{ frequency: `${id}-frequency`, duration: `${id}-duration` }}
            error={errors[index]}
            allergies={allergiesTo(line, allergies)}
            urdu={urdu}
            open={open === index}
            onOpen={() => setOpen(index)}
            onChange={(over) => change(index, over)}
            actions={
              <>
                {lines.length > 1 ? (
                  <ActionMenu
                    label={t('patients.more', { name: line.medicineName })}
                    items={[
                      { key: 'up', label: t('prescriptions.moveUp', { name: line.medicineName }), disabled: index === 0, onSelect: () => move(index, -1) },
                      { key: 'down', label: t('prescriptions.moveDown', { name: line.medicineName }), disabled: index === lines.length - 1, onSelect: () => move(index, 1) },
                    ]}
                  />
                ) : null}
                <IconButton size="sm" variant="ghost" icon="close" label={t('prescriptions.removeLine', { name: line.medicineName })} onClick={() => remove(index)} />
              </>
            }
          />
        ))}
      </ol>
      <div className={`flex flex-wrap items-center gap-2 px-4 py-4 sm:px-5 ${lines.length > 0 ? 'border-t border-rule' : ''}`}>
        <div className="max-w-md min-w-56 flex-1">
          <SearchableSelect
            aria-label={t('prescriptions.findMedicine')}
            placeholder={t('prescriptions.findMedicine')}
            value=""
            loadOptions={find}
            onChange={(value) => {
              const medicine = found.current.get(value);
              if (medicine) add(lineOf(medicine), 'dose');
            }}
          />
        </div>
        {/* Alone on its line on a phone, where its words start with the field above. */}
        <Button variant="ghost" className="max-sm:-ms-4" onClick={() => add(EMPTY_LINE, 'medicineName')}>
          {t('prescriptions.writeMedicine')}
        </Button>
      </div>
    </div>
  );
}

/** A field that names itself on a narrow sheet and for a screen reader; the column heading does it on a wide one. */
function Cell({
  label,
  className = '',
  children,
}: {
  label: string;
  className?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={`min-w-0 ${className}`}>
      <label htmlFor={id} className="mb-1 block text-xs text-graphite-600 lines-wide:sr-only">
        {label}
      </label>
      {children(id)}
    </div>
  );
}

function Line({
  line,
  lists,
  error,
  allergies,
  urdu,
  open,
  onOpen,
  onChange,
  actions,
}: {
  line: PrescriptionLine;
  lists: { frequency: string; duration: string };
  error: string | undefined;
  allergies: AllergyDto[];
  urdu: boolean;
  open: boolean;
  onOpen: () => void;
  onChange: (over: Partial<PrescriptionLine>) => void;
  actions: ReactNode;
}) {
  const { t } = useTranslation();
  const errorId = useId();
  const meals = useMemo(() => choices('prescriptions.meals', MEAL_TIMINGS), []);
  const what = [line.strength, line.form, line.route].filter(Boolean).join(' · ');
  const input = (name: 'strength' | 'form' | 'route' | 'dose' | 'frequency' | 'duration' | 'quantity', max: number, options?: string) => (
    <Cell label={t(`prescriptions.fields.${name}`)} className={name === 'dose' || name === 'frequency' ? WHOLE_ROW : ''}>
      {(id) => (
        <Input
          id={id}
          name={name}
          value={line[name] ?? ''}
          maxLength={max}
          {...(options ? { list: options } : {})}
          autoComplete="off"
          onChange={(value) => onChange({ [name]: value || null })}
        />
      )}
    </Cell>
  );
  return (
    <li className={`relative grid gap-y-3 px-4 py-3 sm:px-5 ${WRITING} ${allergies.length > 0 ? 'bg-strike-50' : ''}`}>
      <div className="min-w-0 pe-20 lines-wide:pe-0">
        {line.medicineId === null ? (
          <Input
            name="medicineName"
            aria-label={t('prescriptions.fields.medicine')}
            placeholder={t('prescriptions.fields.medicine')}
            aria-invalid={error && line.medicineName.trim() === '' ? true : undefined}
            {...(error ? { 'aria-describedby': errorId } : {})}
            value={line.medicineName}
            maxLength={200}
            onChange={(medicineName) => onChange({ medicineName })}
          />
        ) : (
          <>
            <p className="text-base font-medium text-ink">{line.medicineName}</p>
            {line.genericName ? <p className="text-xs text-graphite-600">{line.genericName}</p> : null}
          </>
        )}
        {open ? null : (
          <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-xs text-graphite-600">
            {what}
            <button
              type="button"
              className="cursor-pointer text-pen-700 underline-offset-2 hover:underline pointer-coarse:-mx-2 pointer-coarse:-my-2.5 pointer-coarse:px-2 pointer-coarse:py-2.5"
              aria-label={t('prescriptions.changeWhat', { name: line.medicineName })}
              onClick={onOpen}
            >
              {t(what ? 'common.edit' : 'prescriptions.addWhat')}
            </button>
          </p>
        )}
      </div>
      <div className="grid min-w-0 grid-cols-1 gap-3 lines-wide:gap-2">
        <div className={`grid grid-cols-2 gap-x-2 gap-y-3 ${FIELD_COLUMNS}`}>
          {input('dose', 100)}
          {input('frequency', 100, lists.frequency)}
          {input('duration', 100, lists.duration)}
          {input('quantity', 50)}
        </div>
        <div className="grid grid-cols-1 gap-x-2 gap-y-3 @2xl:grid-cols-[12rem_minmax(0,1fr)]">
          <Named label={t('prescriptions.fields.meal')}>
            {(id) => (
              <Select id={id} searchable={false} options={meals} value={line.meal} panelMinWidth={190} onChange={(meal) => onChange({ meal: meal as MealTiming })} />
            )}
          </Named>
          <Named label={t('prescriptions.fields.instructions')}>
            {(id) => (
              <Input
                id={id}
                value={line.instructions ?? ''}
                maxLength={500}
                autoComplete="off"
                onChange={(value) => onChange({ instructions: value || null })}
              />
            )}
          </Named>
        </div>
        {open ? (
          <div className="grid grid-cols-3 gap-2">
            {(['strength', 'form', 'route'] as const).map((name) => (
              <Named key={name} label={t(`prescriptions.fields.${name}`)}>
                {(id) => (
                  <Input id={id} value={line[name] ?? ''} maxLength={50} autoComplete="off" onChange={(value) => onChange({ [name]: value || null })} />
                )}
              </Named>
            ))}
          </div>
        ) : null}
        {urdu || line.instructionsUrdu ? (
          <div>
            <Input
              dir="rtl"
              lang="ur"
              aria-label={t('prescriptions.fields.instructionsUrdu')}
              aria-describedby={`${errorId}-urdu`}
              value={line.instructionsUrdu ?? ''}
              maxLength={500}
              onChange={(value) => onChange({ instructionsUrdu: value || null })}
            />
            <p id={`${errorId}-urdu`} className="mt-1 text-xs text-graphite-500">
              {t(line.instructionsUrdu ? 'prescriptions.urduCheck' : 'prescriptions.urduNone')}
            </p>
          </div>
        ) : null}
        {error ? (
          <p id={errorId} role="alert" className="flex items-start gap-1.5 text-sm text-strike-700">
            <Icon name="alert" size={14} className="mt-0.5" />
            <span>{error}</span>
          </p>
        ) : null}
        {allergies.map((allergy) => (
          <p key={allergy.id} role="alert" className="flex items-start gap-1.5 text-sm font-medium text-strike-800 order-first lines-wide:order-none">
            <Icon name="alert" size={16} className="mt-0.5 text-strike-600" />
            <span>
              {t('prescriptions.allergicTo', {
                substance: allergy.substance,
                severity: t(`allergies.severities.${allergy.severity}`).toLocaleLowerCase(),
              })}
              {allergy.reaction ? `. ${allergy.reaction}` : ''}
            </span>
          </p>
        ))}
      </div>
      <div className="absolute end-2 top-2 flex items-start justify-end gap-0.5 lines-wide:static lines-wide:pt-0.5">{actions}</div>
    </li>
  );
}

/** A field with no column of its own: named above it at every width. */
function Named({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-xs text-graphite-600">
        {label}
      </label>
      {children(id)}
    </div>
  );
}

/** A finished prescription, to read, in the columns it was written in. */
export function LinesList({ lines }: { lines: PrescriptionLine[] }) {
  const { t } = useTranslation();
  const said = (line: PrescriptionLine, name: How) =>
    name === 'meal' ? (line.meal === 'any' ? '' : t(`prescriptions.meals.${line.meal}`)) : (line[name] ?? '');
  // What no medicine says gets no heading.
  const names = HOW.filter((name) => lines.some((line) => said(line, name)));
  return (
    <div className="border-t border-rule">
      <Headings names={names} className={`@min-[50rem]:grid ${COLUMNS}`} columns={HOW_COLUMNS} />
      <ol className="divide-y divide-rule">
        {lines.map((line, index) => (
          // oxlint-disable-next-line react/no-array-index-key
          <li key={index} className={`grid gap-y-2 px-4 py-3 sm:px-5 ${COLUMNS}`}>
            <div className="min-w-0">
              <p className="text-base font-medium text-ink">{line.medicineName}</p>
              <p className="text-xs text-graphite-600">
                {[line.genericName, line.strength, line.form, line.route].filter(Boolean).join(' · ')}
              </p>
            </div>
            <div className="min-w-0 space-y-1.5">
              <dl className={`grid grid-cols-2 gap-x-2 gap-y-2 text-base text-ink ${HOW_COLUMNS}`}>
                {names.map((name) => (
                  // A column stays in its place when it is empty; on a phone there are no columns to keep.
                  <div key={name} className={said(line, name) ? 'min-w-0' : 'hidden @2xl:block'}>
                    <dt className="text-xs text-graphite-500 @min-[50rem]:sr-only">{t(`prescriptions.fields.${name}`)}</dt>
                    <dd>{said(line, name)}</dd>
                  </div>
                ))}
              </dl>
              {line.instructions ? <p className="text-sm text-graphite-700">{line.instructions}</p> : null}
              {line.instructionsUrdu ? <p dir="rtl" lang="ur" className="text-base text-graphite-700">{line.instructionsUrdu}</p> : null}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
