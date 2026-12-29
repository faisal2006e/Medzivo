import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiDelete, apiPost, apiPut } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { ActionMenu, type ActionMenuItem } from '@/components/ui/ActionMenu';
import { Button, IconButton } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { useToast } from '@/components/ui/toast';
import { FieldsDialog, type FieldSpec } from '@/features/clinical/FieldsDialog';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import type { PrescriptionLine, PrescriptionTemplateDto, SavePrescriptionTemplateRequest } from '@/types/api';
import { usePrescriptionTemplates } from '../api';

const medicinesOf = (template: PrescriptionTemplateDto) => template.items.map((item) => item.medicineName).join(', ');

/**
 * Prescriptions this doctor writes often — their own, and those shared with everybody. Choosing one
 * adds its medicines; keeping and deleting them is rarer, and in the menu beside it.
 */
export function PrescriptionTemplates({ lines, onUse }: { lines: PrescriptionLine[]; onUse: (lines: PrescriptionLine[]) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const report = useErrorReporter();
  const client = useQueryClient();
  const templates = usePrescriptionTemplates(true);
  const [doing, setDoing] = useState<'keep' | 'sort' | null>(null);
  const [deleting, setDeleting] = useState<PrescriptionTemplateDto | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => client.invalidateQueries({ queryKey: queryKeys.prescriptionTemplates.all });
  const fields = useMemo<FieldSpec[]>(
    () => [
      { name: 'name', label: t('prescriptions.templates.name'), required: true, max: 100 },
      { name: 'isShared', label: t('prescriptions.templates.shared'), hint: t('prescriptions.templates.sharedHint'), kind: 'check' },
    ],
    [t],
  );
  const remove = async (template: PrescriptionTemplateDto) => {
    setBusy(true);
    try {
      await apiDelete(API.PRESCRIPTION_TEMPLATES.DETAIL(template.id));
      await refresh();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
      setDeleting(null);
    }
  };
  const kept = templates.data ?? [];

  const more: ActionMenuItem[] = [
    { key: 'keep', label: t('prescriptions.templates.keep'), disabled: lines.length === 0, onSelect: () => setDoing('keep') },
    { key: 'sort', label: t('prescriptions.templates.sort'), onSelect: () => setDoing('sort') },
  ];
  return (
    <>
      {kept.length > 0 ? (
        <SearchableSelect
          size="sm"
          aria-label={t('prescriptions.templates.use')}
          placeholder={t('prescriptions.templates.use')}
          panelMinWidth={320}
          triggerClassName="min-w-40"
          value=""
          options={kept.map((template) => ({
            value: String(template.id),
            label: template.name,
            hint: medicinesOf(template),
            ...(template.isShared ? { badge: t('prescriptions.templates.sharedBadge') } : {}),
          }))}
          onChange={(value) => {
            const template = kept.find((one) => String(one.id) === value);
            if (template) onUse(template.items);
          }}
        />
      ) : lines.length > 0 ? (
        <Button size="sm" variant="ghost" className="-mx-3" onClick={() => setDoing('keep')}>
          {t('prescriptions.templates.keep')}
        </Button>
      ) : null}
      {kept.length > 0 ? <ActionMenu label={t('prescriptions.templates.title')} items={more} /> : null}
      {doing === 'keep' ? (
        <FieldsDialog
          title={t('prescriptions.templates.keep')}
          description={t('prescriptions.templates.keepHint')}
          fields={fields}
          values={{ name: '', isShared: false }}
          onClose={() => setDoing(null)}
          onSubmit={async (values) => {
            const body: SavePrescriptionTemplateRequest = { name: values.name.trim(), isShared: values.isShared, items: lines };
            const existing = templates.data?.find((template) => template.name.toLowerCase() === body.name.toLowerCase());
            if (existing) await apiPut(API.PRESCRIPTION_TEMPLATES.DETAIL(existing.id), body);
            else await apiPost(API.PRESCRIPTION_TEMPLATES.LIST, body);
            toast.success(t('prescriptions.templates.kept', { name: body.name }));
            void refresh();
            setDoing(null);
          }}
        />
      ) : null}
      {doing === 'sort' ? (
        <Dialog title={t('prescriptions.templates.sort')} onClose={() => setDoing(null)}>
          {kept.length > 0 ? (
            <ul className="divide-y divide-rule-subtle">
              {kept.map((template) => (
                <li key={template.id} className="flex items-center gap-3 py-2.5 first:pt-0">
                  <div className="min-w-0 flex-1">
                    <p className="text-base font-medium text-ink">
                      {template.name}
                      {template.isShared ? (
                        <span className="ms-2 text-xs font-normal text-graphite-500">{t('prescriptions.templates.sharedBadge')}</span>
                      ) : null}
                    </p>
                    <p className="truncate text-sm text-graphite-500">{medicinesOf(template)}</p>
                  </div>
                  <IconButton size="sm" variant="ghost" icon="trash" label={t('prescriptions.templates.delete', { name: template.name })} onClick={() => setDeleting(template)} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-base text-graphite-600">{t('prescriptions.templates.none')}</p>
          )}
        </Dialog>
      ) : null}
      {deleting ? (
        <ConfirmDialog
          title={t('prescriptions.templates.deleteTitle', { name: deleting.name })}
          description={t('prescriptions.templates.deleteBody')}
          confirmLabel={t('common.delete')}
          pending={busy}
          onClose={() => setDeleting(null)}
          onConfirm={() => void remove(deleting)}
        />
      ) : null}
    </>
  );
}
