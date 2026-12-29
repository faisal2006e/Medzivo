import { useState, type ReactNode } from 'react';
import { useQueries } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  useForm,
  type DefaultValues,
  type FieldPath,
  type FieldValues,
  type Resolver,
  type UseFormReturn,
} from 'react-hook-form';
import { toApiError } from '@/api/client';
import { ConflictNotice, FormActions } from '@/components/form';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/ErrorState';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { FormSkeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/toast';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import { useUnsavedChanges } from '@/tabs/hooks';
import { ErrorCode } from '@/types/envelope';
import { P } from '@/types/permissions';
import {
  settingsGroupQuery,
  useSaveSettingsGroup,
  type SettingGroup,
  type SettingGroups,
  type SettingsGroupSave,
} from '../api';
import { FOLLOW, settleForm, START_OVER } from '@/components/form/settleForm';

/** The groups a page edits, as saved. */
export type SavedGroups<G extends SettingGroup> = Pick<SettingGroups, G>;

export interface SettingsGroupsFormProps<G extends SettingGroup, V extends FieldValues> {
  /** The settings groups on the page, each saved whole and only when it changed. */
  groups: readonly G[];
  title: string;
  /** The form's values are keyed by group (`business.name`), so a group's server errors land on its fields. */
  toValues: (saved: SavedGroups<G>) => V;
  toGroups: (values: V) => SavedGroups<G>;
  resolver: Resolver<V>;
  /** What the toast says once everything is saved. */
  savedMessage: string;
  /** After a save — e.g. the signed-in user's copy of the business's name. */
  onSaved?: () => unknown;
  /** A section above the form that is saved on its own (the logo); shown once the groups have loaded. */
  above?: ReactNode;
  children: (form: UseFormReturn<V>) => ReactNode;
}

/**
 * A settings page over one or more typed groups (docs/16 §5): reads them, edits them in one
 * form, and saves each group that changed — whole, as the server validates it — putting a
 * group's field errors on that group's fields. Settings.View reads; Settings.Update changes.
 */
export function SettingsGroupsForm<G extends SettingGroup, V extends FieldValues>(
  props: SettingsGroupsFormProps<G, V>,
) {
  const { t } = useTranslation();
  const { groups, title } = props;
  const results = useQueries({ queries: groups.map((group) => settingsGroupQuery(group)) });

  const header = <PageHeader title={title} />;

  // Only a first read that failed takes the page: a later one leaves what is being typed alone.
  const failed = results.find((result) => result.isLoadingError);
  if (failed) {
    return (
      <div className="space-y-6">
        {header}
        <ErrorState
          error={failed.error}
          title={t('settings.form.loadFailed')}
          onRetry={() => results.forEach((result) => void result.refetch())}
          retrying={results.some((result) => result.isFetching)}
        />
      </div>
    );
  }
  if (results.some((result) => result.data === undefined)) {
    return (
      <div className="space-y-6" aria-busy="true">
        {header}
        <FormSkeleton rows={5} />
      </div>
    );
  }

  const keyed = (from: { data: unknown }[]) =>
    Object.fromEntries(groups.map((group, index) => [group, from[index]!.data])) as SavedGroups<G>;
  return (
    <div className="space-y-6">
      {header}
      <GroupsEditor
        {...props}
        saved={keyed(results)}
        latest={async () =>
          keyed(await Promise.all(results.map((result) => result.refetch({ throwOnError: true }))))
        }
      />
    </div>
  );
}

function GroupsEditor<G extends SettingGroup, V extends FieldValues>({
  groups,
  saved,
  latest,
  toValues,
  toGroups,
  resolver,
  savedMessage,
  onSaved,
  above,
  children,
}: SettingsGroupsFormProps<G, V> & {
  saved: SavedGroups<G>;
  /** Reads the groups again. */
  latest: () => Promise<SavedGroups<G>>;
}) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const report = useErrorReporter();
  const save = useSaveSettingsGroup();
  const editable = can(P.Settings.Update);
  const [conflict, setConflict] = useState(false);
  // A group is saved whole, so a field nobody touched follows what somebody else saved meanwhile
  // rather than putting back what it was; one being typed in keeps every word.
  const form = useForm<V>({
    resolver,
    defaultValues: toValues(saved) as DefaultValues<V>,
    values: toValues(saved),
    resetOptions: FOLLOW,
  });
  const { isDirty } = form.formState;
  useUnsavedChanges(isDirty);
  const start = (from: SavedGroups<G>) => {
    form.reset(toValues(from), START_OVER);
    setConflict(false);
  };

  /** A group's field errors, on the group's own fields. */
  const placeErrors = (group: G, error: unknown): boolean => {
    const fields = toApiError(error).fields;
    if (!fields) return false;
    let first = true;
    for (const [key, messages] of Object.entries(fields)) {
      form.setError(
        `${group}.${key}` as FieldPath<V>,
        { type: 'server', message: messages.join(' ') },
        { shouldFocus: first },
      );
      first = false;
    }
    return true;
  };

  const submit = form.handleSubmit(async (values) => {
    const next = toGroups(values);
    const sent = structuredClone(form.getValues());
    const after = { ...saved };
    const dirty = form.formState.dirtyFields as Record<string, unknown>;
    setConflict(false);
    for (const group of groups.filter((g) => dirty[g] !== undefined)) {
      try {
        const body = await save.mutateAsync({ group, body: next[group] } as SettingsGroupSave);
        after[group] = body as SavedGroups<G>[G];
      } catch (error) {
        if (toApiError(error).code === ErrorCode.ConcurrencyConflict) setConflict(true);
        else report(error, (apiError) => placeErrors(group, apiError));
        return;
      }
    }
    settleForm(form, { sent, saved: toValues(after) });
    // It is saved whatever comes of this: a name read again a moment later is not a failed save.
    await Promise.resolve(onSaved?.()).catch(() => undefined);
    toast.success(savedMessage);
  });

  const loadLatest = async () => {
    try {
      start(await latest());
    } catch (error) {
      report(error);
    }
  };

  return (
    <div className="max-w-4xl">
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

      {above ? <div className="mb-6 border-b border-rule">{above}</div> : null}

      <form onSubmit={submit} noValidate>
        <fieldset disabled={!editable} className="min-w-0">
          {children(form)}
        </fieldset>

        {editable ? (
          <FormActions state={save.isPending ? 'saving' : isDirty ? 'unsaved' : null}>
            {isDirty ? (
              <Button disabled={save.isPending} onClick={() => start(saved)}>
                {t('settings.form.reset')}
              </Button>
            ) : null}
            <Button type="submit" variant="primary" disabled={!isDirty} busy={save.isPending}>
              {t('settings.form.save')}
            </Button>
          </FormActions>
        ) : null}
      </form>
    </div>
  );
}
