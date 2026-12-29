import React, { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/client';
import { ConflictNotice, FormActions } from '@/components/form';
import { Button } from '@/components/ui/Button';
import { DetailItem } from '@/components/ui/DetailItem';
import { ErrorState } from '@/components/ui/ErrorState';
import { Field, FormSection } from '@/components/ui/Field';
import { Icon } from '@/components/ui/Icon';
import { Input } from '@/components/ui/Input';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { Segmented } from '@/components/ui/Segmented';
import { FormSkeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/toast';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import { RTL_LOCALES, setLocale } from '@/i18n';
import { useUnsavedChanges } from '@/tabs/hooks';
import type { RegionalSettingsDto } from '@/types/auth';
import { ErrorCode } from '@/types/envelope';
import type { SelectOption } from '@/types/lookup';
import { P } from '@/types/permissions';
import {
  applyFormatSettings,
  createFormatter,
  formatSettingsFromRegional,
  type Formatter,
} from '@/utils/format';
import { fetchRegionalDefaults, useRegional, useSaveRegional } from './api';
import type { RegionalChoicesDto } from './types';

/**
 * `/settings/regional`, Language & region: how this business writes things
 * (the NewSchoolSystems regional model, ADR-043).
 *
 * One decision per business, taken here and applied everywhere: every date,
 * time, number and amount on every screen, grid, export, printed page and the
 * sign-in page. The examples at the foot of the form are written with exactly
 * the formatter the rest of the app uses once this is saved, so what they show
 * is not an approximation. Everyone with Settings.View can read it; changing it
 * needs Settings.Update.
 */

/** Language names are written in their OWN script, so anyone can find theirs whatever the screen shows. */
const LANGUAGES: Record<string, { native: string }> = {
  en: { native: 'English' },
  ur: { native: 'اردو' },
  ar: { native: 'العربية' },
};

/** A Saturday in September: day and month differ, so every pattern shows which is which. */
const SAMPLE_DATE = '2026-09-05';
/** A morning time — "9:05 am" on a 12-hour clock, "09:05" on a 24-hour one — read in UTC, so the zone cannot move it. */
const SAMPLE_TIME = '2026-09-05T09:05:00Z';
const SAMPLE_NUMBER = 1234567.891;
const SAMPLE_MONEY = '1234567.5';
/** A round amount: with no decimal places it still reads as the same money, not as another price. */
const SAMPLE_PRICE = '1250';
/** The usual decimal places; any other the setting already holds is added. */
const DECIMAL_CHOICES = [0, 2, 3];
/** Monday, Saturday and Sunday first — the week starts one of those almost everywhere. */
const WEEK_START_CHOICES = [1, 6, 0, 2, 3, 4, 5];

type FieldErrors = Partial<Record<keyof RegionalSettingsDto, string[]>>;

const SETTING_KEYS: ReadonlySet<string> = new Set<keyof RegionalSettingsDto>([
  'locale',
  'country',
  'timeZone',
  'dateFormat',
  'timeFormat',
  'weekStartsOn',
  'weekendDays',
  'numberFormat',
  'currency',
  'currencyDecimals',
  'currencyDisplay',
  'phoneCode',
]);

/** The control each setting's error is announced on, for the first-error focus. */
const fieldId = (key: keyof RegionalSettingsDto) => `regional-${key}`;

/** The same settings whatever order the weekend days were picked in. */
function canonical(value: RegionalSettingsDto): string {
  return JSON.stringify({ ...value, weekendDays: value.weekendDays.toSorted((x, y) => x - y) });
}

function sameSettings(a: RegionalSettingsDto, b: RegionalSettingsDto): boolean {
  return canonical(a) === canonical(b);
}

let zoneCache: SelectOption[] | null = null;

/** Every IANA zone the browser knows, with its offset now, grouped by region. Built once. */
function timeZoneOptions(): SelectOption[] {
  if (zoneCache) return zoneCache;
  let zones: string[];
  try {
    zones = Intl.supportedValuesOf('timeZone');
  } catch {
    zones = ['Europe/London', 'Europe/Dublin', 'Europe/Paris', 'America/New_York', 'Asia/Dubai'];
  }
  zoneCache = zones.map((zone) => zoneOption(zone));
  return zoneCache;
}

function zoneOption(zone: string): SelectOption {
  return {
    value: zone,
    label: zone.replaceAll('_', ' '),
    hint: offsetOf(zone),
    group: zone.includes('/') ? zone.split('/')[0]! : 'UTC',
  };
}

/** "UTC+1" — the zone's offset now (summer time included). */
function offsetOf(zone: string): string {
  try {
    const part = new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'shortOffset' })
      .formatToParts(new Date())
      .find((p) => p.type === 'timeZoneName');
    return part?.value.replace('GMT', 'UTC') ?? '';
  } catch {
    return '';
  }
}

/** Country and currency names, in the interface language. */
function displayNames(language: string) {
  const make = (type: 'region' | 'currency') => {
    try {
      return new Intl.DisplayNames([language], { type });
    } catch {
      return null;
    }
  };
  const region = make('region');
  const currency = make('currency');
  return {
    country: (code: string) => region?.of(code) ?? code,
    currency: (code: string) => currency?.of(code) ?? code,
  };
}

export default function RegionalSettingsPage() {
  const { t } = useTranslation();
  const regional = useRegional();

  if (regional.data === undefined) {
    return (
      <div className="space-y-6" aria-busy={regional.isPending}>
        <PageHeader title={t('settings.regional.title')} />
        {regional.isError ? (
          <ErrorState
            error={regional.error}
            title={t('settings.regional.loadFailed')}
            onRetry={() => void regional.refetch()}
            retrying={regional.isFetching}
          />
        ) : (
          <FormSkeleton rows={6} />
        )}
      </div>
    );
  }

  return (
    <RegionalEditor
      saved={regional.data.settings}
      choices={regional.data.choices}
      reload={() => regional.refetch({ throwOnError: true })}
    />
  );
}

function RegionalEditor({
  saved,
  choices,
  reload,
}: {
  saved: RegionalSettingsDto;
  choices: RegionalChoicesDto;
  /** Reads what is saved again. */
  reload: () => Promise<unknown>;
}) {
  const { t, i18n } = useTranslation();
  const { can, refreshMe } = useAuth();
  const toast = useToast();
  const report = useErrorReporter();
  const save = useSaveRegional();
  const editable = can(P.Settings.Update);

  // Only what was changed here: the settings are saved whole, so every other one stays as it is
  // saved now, not as it was when this page opened.
  const [draft, setDraft] = useState<Partial<RegionalSettingsDto>>({});
  const [errors, setErrors] = useState<FieldErrors>({});
  const [conflict, setConflict] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const current = useMemo<RegionalSettingsDto>(() => ({ ...saved, ...draft }), [saved, draft]);
  const dirty = !sameSettings(current, saved);
  useUnsavedChanges(dirty);

  const letGo = () => {
    setDraft({});
    setErrors({});
    setConflict(false);
  };

  const names = useMemo(() => displayNames(i18n.language), [i18n.language]);
  const preview = useMemo(() => createFormatter(formatSettingsFromRegional(current)), [current]);
  /** The formatter with one setting changed — how each choice's sample is written. */
  const withSetting = (change: Partial<RegionalSettingsDto>): Formatter =>
    createFormatter(formatSettingsFromRegional({ ...current, ...change }));

  const countryOptions = useMemo<SelectOption[]>(
    () =>
      choices.countries
        .map((code) => ({ value: code, label: names.country(code), badge: code }))
        .toSorted((a, b) => a.label.localeCompare(b.label)),
    [choices.countries, names],
  );

  const currencyOptions = useMemo<SelectOption[]>(
    () =>
      choices.currencies.map((code) => ({
        value: code,
        label: names.currency(code),
        badge: code,
      })),
    [choices.currencies, names],
  );

  const zones = timeZoneOptions();
  // A zone the browser lists under another name (Asia/Kolkata as Asia/Calcutta) is still offered.
  const zoneOptions = zones.some((option) => option.value === current.timeZone)
    ? zones
    : [zoneOption(current.timeZone), ...zones];

  const set = <K extends keyof RegionalSettingsDto>(key: K, value: RegionalSettingsDto[K]) => {
    setDraft((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => {
      if (!previous[key]) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
  };

  const country = names.country(current.country);
  const weekdays = preview.weekdayNames('long');
  const shortWeekdays = preview.weekdayNames('short');
  const weekOrder = Array.from({ length: 7 }, (_, index) => (current.weekStartsOn + index) % 7);
  const decimals = DECIMAL_CHOICES.includes(current.currencyDecimals)
    ? DECIMAL_CHOICES
    : [...DECIMAL_CHOICES, current.currencyDecimals].toSorted((a, b) => a - b);

  const applyUsual = async () => {
    setSuggesting(true);
    try {
      const usual = await fetchRegionalDefaults(current.country);
      // The language is the business's own choice; the rest follows the country.
      setDraft((previous) => ({ ...usual, locale: previous.locale ?? saved.locale }));
      setErrors({});
      toast.info(t('settings.regional.usualApplied', { country }));
    } catch (error) {
      report(error);
    } finally {
      setSuggesting(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editable || !dirty) return;
    const sent = draft;
    setConflict(false);
    try {
      const next = await save.mutateAsync(current);
      // What was changed again while the save was on its way is still to be saved.
      setDraft(
        (now) =>
          Object.fromEntries(
            Object.entries(now).filter(
              ([key, value]) => value !== sent[key as keyof RegionalSettingsDto],
            ),
          ) as Partial<RegionalSettingsDto>,
      );
      setErrors({});
      // Everywhere, now: this tab, every open tab and grid, the language and direction.
      applyFormatSettings(formatSettingsFromRegional(next));
      setLocale(next.locale);
      toast.success(t('settings.regional.saved'));
      // The session carries the settings too; it re-reads them so a refresh keeps them.
      await refreshMe().catch(() => undefined);
    } catch (error) {
      if (toApiError(error).code === ErrorCode.ConcurrencyConflict) {
        setConflict(true);
        return;
      }
      report(error, (apiError) => {
        const fields = toApiError(apiError).fields;
        if (!fields || !Object.keys(fields).every((key) => SETTING_KEYS.has(key))) return false;
        setErrors(fields as FieldErrors);
        const first = Object.keys(fields)[0] as keyof RegionalSettingsDto;
        document.getElementById(fieldId(first))?.focus();
        return true;
      });
    }
  };

  const loadLatest = async () => {
    try {
      await reload();
      letGo();
    } catch (error) {
      report(error);
    }
  };

  /** A language in its own script, with "Urdu, right to left" under it; nothing under English on an English screen. */
  const languageOption = (locale: string): SelectOption => {
    const native = LANGUAGES[locale]?.native ?? locale;
    const translated = t(`settings.regional.languages.${locale}`, { defaultValue: locale });
    return {
      value: locale,
      label: native,
      hint: [
        translated === native ? null : translated,
        RTL_LOCALES.has(locale) ? t('settings.regional.rtl') : null,
      ]
        .filter(Boolean)
        .join(', '),
    };
  };

  const phoneSample = `${current.phoneCode ?? ''} 1234 567890`.trim();

  return (
    <div className="space-y-6">
      <PageHeader title={t('settings.regional.title')} />

      <form onSubmit={submit} noValidate className="max-w-4xl">
        {!editable ? (
          <Notice tone="neutral" className="mb-6">
            {t('settings.form.readOnly')}
          </Notice>
        ) : null}

        {conflict ? (
          <div className="mb-6">
            <ConflictNotice onLoad={() => void loadLatest()} />
          </div>
        ) : null}

        {Object.keys(errors).length > 0 ? (
          <Notice
            tone="strike"
            live="alert"
            title={t('settings.regional.invalidTitle')}
            className="mb-6"
          >
            {t('settings.regional.invalid')}
          </Notice>
        ) : null}

        {/* The sections stand together, so the first of them starts without a rule. */}
        <div>
          <FormSection
            title={t('settings.regional.region')}
            hint={t('settings.regional.regionHint')}
          >
            <Field
              id={fieldId('locale')}
              label={t('settings.regional.language')}
              hint={choices.locales.length < 2 ? t('settings.regional.oneLanguage') : undefined}
              errors={errors.locale}
            >
              <SearchableSelect
                value={current.locale}
                onChange={(value) => value && set('locale', value)}
                options={choices.locales.map(languageOption)}
                // One language is not a choice.
                disabled={!editable || choices.locales.length < 2}
                renderOption={(option) => (
                  <>
                    <span lang={option.value} className="block truncate">
                      {option.label}
                    </span>
                    {option.hint ? (
                      <span className="block truncate text-xs text-graphite-500">
                        {option.hint}
                      </span>
                    ) : null}
                  </>
                )}
              />
            </Field>
            <div>
              <Field
                id={fieldId('country')}
                label={t('settings.regional.country')}
                errors={errors.country}
              >
                <SearchableSelect
                  value={current.country}
                  onChange={(value) => value && set('country', value)}
                  options={countryOptions}
                  disabled={!editable}
                  searchable
                />
              </Field>
              {editable ? (
                <Button
                  variant="quiet"
                  size="sm"
                  className="-ms-3 mt-0.5"
                  onClick={() => void applyUsual()}
                  busy={suggesting}
                >
                  {t('settings.regional.useUsual', { country })}
                </Button>
              ) : null}
            </div>
            <Field
              id={fieldId('timeZone')}
              label={t('settings.regional.timeZone')}
              errors={errors.timeZone}
              hint={t('settings.regional.timeZoneNow', {
                time: preview.time(new Date()),
                offset: offsetOf(current.timeZone),
              })}
            >
              <SearchableSelect
                value={current.timeZone}
                onChange={(value) => value && set('timeZone', value)}
                options={zoneOptions}
                disabled={!editable}
                searchable
              />
            </Field>
            <Field
              id={fieldId('phoneCode')}
              label={t('settings.regional.phoneCode')}
              errors={errors.phoneCode}
              hint={t('settings.regional.phoneCodeHint')}
            >
              <Input
                value={current.phoneCode ?? ''}
                onChange={(value) => set('phoneCode', value.trim() === '' ? null : value.trim())}
                placeholder="+44"
                disabled={!editable}
                inputMode="tel"
                autoComplete="off"
                dir="ltr"
                className="max-w-40"
              />
            </Field>
          </FormSection>

          <FormSection title={t('settings.regional.dates')}>
            <Field
              id={fieldId('dateFormat')}
              label={t('settings.regional.dateFormat')}
              errors={errors.dateFormat}
            >
              <SearchableSelect
                value={current.dateFormat}
                onChange={(value) => value && set('dateFormat', value)}
                disabled={!editable}
                options={choices.dateFormats.map((pattern) => ({
                  value: pattern,
                  label: withSetting({ dateFormat: pattern }).date(SAMPLE_DATE),
                  hint: pattern,
                }))}
              />
            </Field>
            <GroupField label={t('settings.regional.timeFormat')} errors={errors.timeFormat}>
              <Segmented
                id={fieldId('timeFormat')}
                label={t('settings.regional.timeFormat')}
                size="md"
                disabled={!editable}
                value={current.timeFormat}
                onChange={(value) => set('timeFormat', value)}
                options={choices.timeFormats.map((format) => ({
                  value: format,
                  label: createFormatter({
                    ...formatSettingsFromRegional({ ...current, timeFormat: format }),
                    timeZone: 'UTC',
                  }).time(SAMPLE_TIME),
                }))}
              />
            </GroupField>
            <Field
              id={fieldId('weekStartsOn')}
              label={t('settings.regional.weekStartsOn')}
              errors={errors.weekStartsOn}
            >
              <SearchableSelect
                value={String(current.weekStartsOn)}
                onChange={(value) => value && set('weekStartsOn', Number(value))}
                disabled={!editable}
                options={WEEK_START_CHOICES.map((day) => ({
                  value: String(day),
                  label: weekdays[day]!,
                }))}
              />
            </Field>
            <GroupField
              label={t('settings.regional.weekend')}
              errors={errors.weekendDays}
              hint={t('settings.regional.weekendHint', { max: choices.maxWeekendDays })}
              wide
            >
              <div
                id={fieldId('weekendDays')}
                tabIndex={-1}
                className="grid max-w-md grid-cols-7 gap-1 sm:gap-1.5"
              >
                {weekOrder.map((day) => {
                  const off = current.weekendDays.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      aria-pressed={off}
                      aria-label={weekdays[day]}
                      disabled={
                        !editable || (!off && current.weekendDays.length >= choices.maxWeekendDays)
                      }
                      onClick={() =>
                        set(
                          'weekendDays',
                          off
                            ? current.weekendDays.filter((d) => d !== day)
                            : [...current.weekendDays, day].toSorted((a, b) => a - b),
                        )
                      }
                      className={`h-9 rounded-md border text-sm transition-colors disabled:cursor-default pointer-coarse:h-11 ${
                        off
                          ? 'border-pen-600 bg-pen-50 font-medium text-pen-800'
                          : 'border-rule-strong bg-surface text-graphite-600 enabled:hover:bg-graphite-50 enabled:hover:text-ink'
                      } ${!editable || off ? '' : 'disabled:opacity-50'}`}
                    >
                      {shortWeekdays[day]}
                    </button>
                  );
                })}
              </div>
            </GroupField>
          </FormSection>

          <FormSection title={t('settings.regional.numbers')}>
            <Field
              id={fieldId('currency')}
              label={t('settings.regional.currency')}
              errors={errors.currency}
            >
              <SearchableSelect
                value={current.currency}
                onChange={(value) => value && set('currency', value)}
                options={currencyOptions}
                disabled={!editable}
                searchable
              />
            </Field>
            <Field
              id={fieldId('numberFormat')}
              label={t('settings.regional.numberFormat')}
              errors={errors.numberFormat}
            >
              <SearchableSelect
                value={current.numberFormat}
                onChange={(value) =>
                  value && set('numberFormat', value as RegionalSettingsDto['numberFormat'])
                }
                disabled={!editable}
                options={choices.numberFormats.map((format) => ({
                  value: format,
                  label: withSetting({ numberFormat: format }).number(SAMPLE_NUMBER, {
                    decimals: 2,
                  }),
                  hint: t(`settings.regional.numberFormats.${format}`),
                }))}
              />
            </Field>
            <GroupField
              label={t('settings.regional.currencyDisplay')}
              errors={errors.currencyDisplay}
            >
              <Segmented
                id={fieldId('currencyDisplay')}
                label={t('settings.regional.currencyDisplay')}
                size="md"
                disabled={!editable}
                value={current.currencyDisplay}
                onChange={(value) => set('currencyDisplay', value)}
                options={choices.currencyDisplays.map((display) => ({
                  value: display,
                  label: withSetting({ currencyDisplay: display }).money(SAMPLE_PRICE),
                }))}
              />
            </GroupField>
            <GroupField
              label={t('settings.regional.decimals')}
              errors={errors.currencyDecimals}
              hint={t('settings.regional.decimalsHint')}
              wide
            >
              <Segmented
                id={fieldId('currencyDecimals')}
                label={t('settings.regional.decimals')}
                size="md"
                disabled={!editable}
                value={String(current.currencyDecimals)}
                onChange={(value) => set('currencyDecimals', Number(value))}
                options={decimals.map((places) => ({
                  value: String(places),
                  label: withSetting({ currencyDecimals: places }).money(SAMPLE_PRICE),
                }))}
              />
            </GroupField>
          </FormSection>

          <FormSection
            title={t('settings.regional.preview')}
            hint={t('settings.regional.previewHint')}
          >
            <aside aria-label={t('settings.regional.preview')} className="col-span-full">
              <dl
                className="grid grid-cols-2 gap-x-5 gap-y-4 tabular-nums"
                lang={current.locale}
                dir={RTL_LOCALES.has(current.locale) ? 'rtl' : 'ltr'}
              >
                <DetailItem label={t('settings.regional.previewToday')}>
                  {preview.longDate(preview.today())}
                </DetailItem>
                <DetailItem label={t('settings.regional.previewDate')}>
                  {preview.date(preview.today())}
                </DetailItem>
                <DetailItem label={t('settings.regional.previewTime')}>
                  {preview.time(new Date())}
                </DetailItem>
                <DetailItem label={t('settings.regional.previewPhone')}>{phoneSample}</DetailItem>
                <DetailItem label={t('settings.regional.previewNumber')}>
                  {preview.number(SAMPLE_NUMBER, { decimals: 2 })}
                </DetailItem>
                <DetailItem label={t('settings.regional.previewMoney')}>
                  {preview.money(SAMPLE_MONEY)}
                </DetailItem>
              </dl>
            </aside>
          </FormSection>
        </div>

        {editable ? (
          <FormActions state={save.isPending ? 'saving' : dirty ? 'unsaved' : null}>
            {dirty ? (
              <Button disabled={save.isPending} onClick={letGo}>
                {t('settings.form.reset')}
              </Button>
            ) : null}
            <Button type="submit" variant="primary" disabled={!dirty} busy={save.isPending}>
              {t('settings.form.save')}
            </Button>
          </FormActions>
        ) : null}
      </form>
    </div>
  );
}

/**
 * A labelled group of buttons: a segmented choice, or the weekend days. `Field` binds its label to one control with `for`; a group
 * has no single control to bind, so it is a fieldset named by its legend.
 */
function GroupField({
  label,
  hint,
  errors,
  wide,
  children,
}: {
  label: string;
  hint?: string;
  errors?: string[] | undefined;
  wide?: boolean;
  children: React.ReactNode;
}) {
  const id = useId();
  const messages = (errors ?? []).filter(Boolean);
  const invalid = messages.length > 0;
  return (
    <fieldset
      aria-describedby={invalid ? `${id}-error` : hint ? `${id}-hint` : undefined}
      className={`min-w-0 ${wide ? 'col-span-full' : ''}`}
    >
      <legend className="mb-1.5 text-sm font-medium text-graphite-800">{label}</legend>
      {children}
      {invalid ? (
        <p
          id={`${id}-error`}
          role="alert"
          className="mt-1.5 flex items-start gap-1.5 text-sm text-strike-700"
        >
          <Icon name="alert" size={14} className="mt-[3px]" />
          <span>{messages.join(' ')}</span>
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="mt-1.5 text-xs text-graphite-500">
          {hint}
        </p>
      ) : null}
    </fieldset>
  );
}
