import React, { useEffect, useId, useRef } from 'react';
import {
  useForm,
  type DefaultValues,
  type FieldPath,
  type FieldValues,
  type Resolver,
  type UseFormReturn,
} from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useServerErrors } from '@/components/form/useServerErrors';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { FormSkeleton } from '@/components/ui/Skeleton';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import { useMasterCreate, useMasterDetail, useMasterUpdate, type MasterApi } from './api';

export interface MasterFormDialogProps<
  TValues extends FieldValues,
  TDto extends { id: number },
  TSave,
> {
  /** The record to edit, or null to create one. */
  id: number | null;
  api: MasterApi<TDto, TSave>;
  title: string;
  description?: React.ReactNode;
  resolver: Resolver<TValues>;
  emptyValues: TValues;
  toValues: (dto: TDto) => TValues;
  toRequest: (values: TValues) => TSave;
  onClose: () => void;
  onSaved: (dto: TDto, created: boolean) => void;
  /** The fields. The record is null while creating. */
  children: (form: UseFormReturn<TValues>, record: TDto | null) => React.ReactNode;
  /** Server path → form field, where the form names a field differently. */
  fieldMap?: Partial<Record<string, FieldPath<TValues>>>;
  /** Two columns of fields in a wider dialog. */
  columns?: 1 | 2;
}

/**
 * The create/edit dialog of a master list. ONE dialog for its whole life —
 * loading, failed or showing the form — so focus returns to whatever opened it
 * when it closes. The record is read fresh (`GET /{id}`) rather than taken
 * from the grid row: a lean grid row lacks the columns the user hid, and
 * saving what is missing would blank it.
 */
export function MasterFormDialog<TValues extends FieldValues, TDto extends { id: number }, TSave>(
  props: MasterFormDialogProps<TValues, TDto, TSave>,
) {
  const { id, api, title, description, onClose, columns = 1 } = props;
  const { t } = useTranslation();
  const formId = useId();
  const detail = useMasterDetail(api, id);
  const create = useMasterCreate(api);
  const update = useMasterUpdate(api);
  const saving = create.isPending || update.isPending;
  const ready = id === null || detail.isSuccess;

  return (
    <Dialog
      title={title}
      description={description}
      onClose={onClose}
      dismissOnBackdrop={false}
      wide={columns === 2}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>
            {t('common.cancel')}
          </Button>
          {ready ? (
            <Button type="submit" form={formId} variant="primary" busy={saving}>
              {id === null ? title : t('common.saveChanges')}
            </Button>
          ) : null}
        </>
      }
    >
      {id !== null && detail.isPending ? (
        <FormSkeleton rows={2} />
      ) : id !== null && detail.isError ? (
        <ErrorState
          error={detail.error}
          onRetry={() => void detail.refetch()}
          retrying={detail.isFetching}
          className="py-6"
        />
      ) : (
        <MasterForm
          key={detail.data?.id ?? 'new'}
          {...props}
          formId={formId}
          record={detail.data ?? null}
          save={(body, record) =>
            record ? update.mutateAsync({ id: record.id, body }) : create.mutateAsync(body)
          }
        />
      )}
    </Dialog>
  );
}

function MasterForm<TValues extends FieldValues, TDto extends { id: number }, TSave>({
  formId,
  record,
  resolver,
  emptyValues,
  toValues,
  toRequest,
  onSaved,
  children,
  fieldMap,
  columns = 1,
  save,
}: MasterFormDialogProps<TValues, TDto, TSave> & {
  formId: string;
  record: TDto | null;
  save: (body: TSave, record: TDto | null) => Promise<TDto>;
}) {
  const report = useErrorReporter();
  const formRef = useRef<HTMLFormElement>(null);
  const form = useForm<TValues>({
    resolver,
    defaultValues: (record ? toValues(record) : emptyValues) as DefaultValues<TValues>,
  });
  const applyServerErrors = useServerErrors(form, fieldMap ? { fieldMap } : {});

  // A record that loaded after the dialog opened: the dialog focused what it
  // had then (its buttons), so the first field takes the focus now.
  useEffect(() => {
    const container = formRef.current;
    if (!container || container.contains(document.activeElement)) return;
    container
      .querySelector<HTMLElement>(
        'input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), [role="combobox"]:not([disabled])',
      )
      ?.focus();
  }, []);

  const submit = form.handleSubmit(async (values) => {
    try {
      const saved = await save(toRequest(values), record);
      onSaved(saved, record === null);
    } catch (error) {
      report(error, applyServerErrors);
    }
  });

  return (
    <form
      ref={formRef}
      id={formId}
      onSubmit={submit}
      noValidate
      className={columns === 2 ? 'grid gap-4 sm:grid-cols-2' : 'grid gap-4'}
    >
      {children(form, record)}
    </form>
  );
}
