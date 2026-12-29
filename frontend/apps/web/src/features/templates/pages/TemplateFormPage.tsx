import { useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { apiGet, apiPost, apiPut } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { FormActions } from '@/components/form';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Button, buttonClass } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Checkbox } from '@/components/ui/Checkbox';
import { ErrorState } from '@/components/ui/ErrorState';
import { Field } from '@/components/ui/Field';
import { Input, Textarea } from '@/components/ui/Input';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/toast';
import { choices, TEMPLATE_KINDS } from '@/features/clinical/options';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import NotFoundPage from '@/pages/NotFound';
import { ROUTES } from '@/routes/access';
import { useTabTitle, useUnsavedChanges } from '@/tabs/hooks';
import type { ClinicalTemplateDto, ClinicalTemplateKind } from '@/types/api';
import { same } from '@/utils/same';
import {
  emptyTemplate,
  FIELD_TYPES,
  MAX_FIELDS,
  MAX_SECTIONS,
  moved,
  newField,
  newSection,
  problemsOf,
  toDraft,
  toRequest,
  type FieldDraft,
  type Problem,
  type SectionDraft,
  type TemplateDraft,
} from '../draft';

/** `/setup/templates/new` and `/setup/templates/:id` (Catalog.Templates). */
export default function TemplateFormPage() {
  const { t } = useTranslation();
  const { id: raw } = useParams();
  const id = raw === undefined ? null : Number(raw);
  const valid = id === null || (Number.isInteger(id) && id > 0);
  const query = useQuery({
    queryKey: queryKeys.templates.detail(id ?? 0),
    queryFn: ({ signal }) => apiGet<ClinicalTemplateDto>(API.TEMPLATES.DETAIL(id!), undefined, signal),
    enabled: valid && id !== null,
  });
  if (!valid) return <NotFoundPage />;
  if (id !== null && query.isPending) return <Loading />;
  if (id !== null && query.isError)
    return (
      <>
        {/* The way back stays, whatever went wrong. */}
        <PageHeader parent={{ to: ROUTES.templates.path, label: t('nav.templates') }} title={t('templates.one')} />
        <ErrorState error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      </>
    );
  return <Editor key={query.data?.id ?? 'new'} template={query.data ?? null} />;
}

/** The page's own shape while it loads: the title, the fields, then a section of questions. */
function Loading() {
  return (
    <div aria-hidden className="max-w-4xl">
      <Skeleton className="mt-6 h-6 w-56" />
      <Skeleton className="mt-8 h-16" />
      <Skeleton className="mt-8 h-64" />
    </div>
  );
}

function Editor({ template }: { template: ClinicalTemplateDto | null }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const toast = useToast();
  const report = useErrorReporter();
  const form = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<TemplateDraft>(() => (template ? toDraft(template) : emptyTemplate()));
  const [saved, setSaved] = useState(draft);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const kinds = useMemo(() => choices('templates.kinds', TEMPLATE_KINDS), []);
  const problems = tried ? problemsOf(draft) : {};
  const changed = !same(draft, saved);
  useUnsavedChanges(changed && !busy);
  useTabTitle(template ? template.name : null);

  const edit = (over: Partial<TemplateDraft>) => setDraft((current) => ({ ...current, ...over }));
  const section = (at: number, over: Partial<SectionDraft>) =>
    edit({ sections: draft.sections.map((one, index) => (index === at ? { ...one, ...over } : one)) });
  const field = (at: number, place: number, over: Partial<FieldDraft>) =>
    section(at, { fields: draft.sections[at]!.fields.map((one, index) => (index === place ? { ...one, ...over } : one)) });
  const said = (problem: Problem | undefined) => (problem ? [t(`templates.problems.${problem}`)] : undefined);
  /** To what was just added, or to the first thing that is missing, once it is drawn. */
  const goTo = (selector: string) =>
    requestAnimationFrame(() => form.current?.querySelector<HTMLElement>(selector)?.focus());

  const save = async () => {
    setTried(true);
    if (Object.keys(problemsOf(draft)).length > 0) {
      goTo('[aria-invalid="true"]');
      return;
    }
    setBusy(true);
    try {
      const body = toRequest(draft);
      if (template) await apiPut(API.TEMPLATES.DETAIL(template.id), body);
      else await apiPost(API.TEMPLATES.LIST, body);
      setSaved(draft);
      toast.success(t('catalogs.saved', { name: body.name }));
      void client.invalidateQueries({ queryKey: queryKeys.templates.all });
      navigate(ROUTES.templates.path, { replace: true });
    } catch (error) {
      setBusy(false);
      report(error);
    }
  };

  return (
    <div ref={form} className="max-w-4xl">
      <PageHeader
        parent={{ to: ROUTES.templates.path, label: t('nav.templates') }}
        title={template ? template.name : t('templates.new')}
        subtitle={t('templates.formHint')}
      />
      <div className="mt-6 grid gap-x-5 gap-y-4 sm:grid-cols-3">
        <Field label={t('fields.name')} required errors={said(problems.name)}>
          <Input value={draft.name} maxLength={100} onChange={(name) => edit({ name })} />
        </Field>
        <Field label={t('templates.kind')} required>
          <Select searchable={false} options={kinds} value={draft.kind} onChange={(kind) => edit({ kind: kind as ClinicalTemplateKind })} />
        </Field>
        <Field label={t('doctors.speciality')} hint={t('templates.specialityHint')}>
          <Input value={draft.speciality} maxLength={100} onChange={(speciality) => edit({ speciality })} />
        </Field>
      </div>
      <Checkbox className="mt-4" label={t('catalogs.isActive')} checked={draft.isActive} onChange={(isActive) => edit({ isActive })} />

      <div className="mt-8 mb-6 space-y-4">
        {problems.sections ? <Notice tone="strike">{t('templates.problems.sections')}</Notice> : null}
        {draft.sections.map((one, at) => (
          <section key={one.key} aria-label={one.title || t('templates.sectionTitle', { number: at + 1 })}>
            <Card className="@container">
              <div className="flex items-end gap-2 px-4 pt-3 pb-4 sm:px-5">
                <div className="max-w-md flex-1">
                  <Field label={t('templates.sectionTitle', { number: at + 1 })} required errors={said(problems[`section.${one.key}`])}>
                    <Input name={one.key} value={one.title} maxLength={100} placeholder={t('templates.sectionExample')} onChange={(title) => section(at, { title })} />
                  </Field>
                </div>
                <div className="ms-auto self-start max-sm:-me-2">
                  <ActionMenu
                    label={t('patients.more', { name: one.title || t('templates.sectionTitle', { number: at + 1 }) })}
                    items={[
                      { key: 'up', label: t('templates.moveUp'), disabled: at === 0, onSelect: () => edit({ sections: moved(draft.sections, at, -1) }) },
                      { key: 'down', label: t('templates.moveDown'), disabled: at === draft.sections.length - 1, onSelect: () => edit({ sections: moved(draft.sections, at, 1) }) },
                      {
                        key: 'remove',
                        label: t('templates.removeSection'),
                        danger: true,
                        separated: true,
                        disabled: draft.sections.length === 1,
                        onSelect: () => edit({ sections: draft.sections.filter((_, index) => index !== at) }),
                      },
                    ]}
                  />
                </div>
              </div>
              <div aria-hidden className={`hidden border-y border-rule bg-frame px-5 py-2 text-xs font-medium text-graphite-600 @2xl:grid ${COLUMNS}`}>
                <span>{t('templates.question')}</span>
                <span>{t('templates.answer')}</span>
                <span>{t('templates.required')}</span>
              </div>
              <ol className="divide-y divide-rule @max-2xl:border-t @max-2xl:border-rule">
                {one.fields.map((question, place) => (
                  <Question
                    key={question.key}
                    question={question}
                    number={place + 1}
                    label={said(problems[`label.${question.key}`])?.[0]}
                    options={said(problems[`options.${question.key}`])?.[0]}
                    onChange={(over) => field(at, place, over)}
                    actions={
                      <ActionMenu
                        label={t('patients.more', { name: question.label || t('templates.questionNumber', { number: place + 1 }) })}
                        items={[
                          { key: 'up', label: t('templates.moveUp'), disabled: place === 0, onSelect: () => section(at, { fields: moved(one.fields, place, -1) }) },
                          { key: 'down', label: t('templates.moveDown'), disabled: place === one.fields.length - 1, onSelect: () => section(at, { fields: moved(one.fields, place, 1) }) },
                          {
                            key: 'remove',
                            label: t('templates.removeQuestion'),
                            danger: true,
                            separated: true,
                            disabled: one.fields.length === 1,
                            onSelect: () => section(at, { fields: one.fields.filter((_, index) => index !== place) }),
                          },
                        ]}
                      />
                    }
                  />
                ))}
              </ol>
              <div className="border-t border-rule px-2 py-2 sm:px-3">
                <Button
                  size="sm"
                  variant="ghost"
                  icon="plus"
                  disabled={one.fields.length >= MAX_FIELDS}
                  onClick={() => {
                    const added = newField(draft);
                    section(at, { fields: [...one.fields, added] });
                    goTo(`[name="${added.key}"]`);
                  }}
                >
                  {t('templates.addQuestion')}
                </Button>
              </div>
            </Card>
          </section>
        ))}
        <Button
          icon="plus"
          disabled={draft.sections.length >= MAX_SECTIONS}
          onClick={() => {
            const added = newSection(draft);
            edit({ sections: [...draft.sections, added] });
            goTo(`[name="${added.key}"]`);
          }}
        >
          {t('templates.addSection')}
        </Button>
      </div>
      <FormActions state={busy ? 'saving' : changed ? 'unsaved' : template ? 'saved' : null}>
        <Link to={ROUTES.templates.path} className={buttonClass('secondary')}>
          {t('common.cancel')}
        </Link>
        <Button
          data-save
          variant="primary"
          busy={busy}
          disabled={template !== null && !changed}
          onClick={() => void save()}
        >
          {t('common.save')}
        </Button>
      </FormActions>
    </div>
  );
}

const COLUMNS = '@2xl:grid-cols-[minmax(0,1fr)_11rem_5rem_2rem] @2xl:gap-x-3';

/** A field that names itself on a narrow page and for a screen reader; the column heading does it on a wide one. */
function Cell({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-xs text-graphite-600 @2xl:sr-only">
        {label}
      </label>
      {children(id)}
    </div>
  );
}

/** One question, as a row; what only some answers need, a unit or the choices, opens on a line under it. */
function Question({
  question,
  number,
  label,
  options,
  onChange,
  actions,
}: {
  question: FieldDraft;
  number: number;
  /** What is missing, in words. */
  label: string | undefined;
  options: string | undefined;
  onChange: (over: Partial<FieldDraft>) => void;
  actions: ReactNode;
}) {
  const { t } = useTranslation();
  const id = useId();
  const types = useMemo(() => choices('templates.types', FIELD_TYPES), []);
  const name = t('templates.questionNumber', { number });
  return (
    <li className={`relative grid gap-y-3 px-4 py-2.5 sm:px-5 ${COLUMNS}`}>
      <Cell label={name}>
        {(cell) => (
          <>
            <Input
              id={cell}
              name={question.key}
              value={question.label}
              maxLength={150}
              aria-required
              aria-invalid={label ? true : undefined}
              {...(label ? { 'aria-describedby': `${id}-label` } : {})}
              onChange={(value) => onChange({ label: value })}
            />
            {label ? (
              <p id={`${id}-label`} role="alert" className="mt-1 text-xs text-strike-700">
                {label}
              </p>
            ) : null}
          </>
        )}
      </Cell>
      <Cell label={t('templates.answer')}>
        {(cell) => <Select id={cell} searchable={false} options={types} value={question.type} onChange={(type) => onChange({ type })} />}
      </Cell>
      <Checkbox
        className="self-start @2xl:pt-2"
        label={<span className="@2xl:sr-only">{t('templates.required')}</span>}
        checked={question.required}
        onChange={(required) => onChange({ required })}
      />
      <div className="flex justify-end @max-2xl:absolute @max-2xl:end-2 @max-2xl:top-1 @2xl:pt-0.5">{actions}</div>
      {question.type === 'number' ? (
        <div className="@2xl:col-start-2">
          <label htmlFor={`${id}-unit`} className="mb-1 block text-xs text-graphite-600">
            {t('labTests.unit')}
          </label>
          <Input id={`${id}-unit`} value={question.unit} maxLength={30} onChange={(unit) => onChange({ unit })} />
        </div>
      ) : question.type === 'choice' ? (
        <div className="@2xl:col-span-2 @2xl:col-start-1">
          <label htmlFor={`${id}-options`} className="mb-1 block text-xs text-graphite-600">
            {t('templates.options')}. {t('templates.optionsHint')}
          </label>
          <Textarea
            id={`${id}-options`}
            rows={Math.min(10, Math.max(3, question.options.split('\n').length))}
            value={question.options}
            aria-invalid={options ? true : undefined}
            {...(options ? { 'aria-describedby': `${id}-choices` } : {})}
            onChange={(value) => onChange({ options: value })}
          />
          {options ? (
            <p id={`${id}-choices`} role="alert" className="mt-1 text-xs text-strike-700">
              {options}
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
