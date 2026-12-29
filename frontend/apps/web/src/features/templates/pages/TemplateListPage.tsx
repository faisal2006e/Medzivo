import { useMemo, useReducer, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { apiDelete } from '@/api/client';
import { API } from '@/api/endpoints';
import { booleanBadgeColumn, dateTimeColumn, labelColumn, recordColumn, textColumn } from '@/components/grid/columns';
import { ClearFilters, boolParam, ChoiceFilter, compactParams, GridToolbar, useSeededFilters } from '@/components/grid/filters';
import { ResourceListPage } from '@/components/grid/ResourceListPage';
import { buttonClass } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Icon } from '@/components/ui/Icon';
import { useToast } from '@/components/ui/toast';
import { labels, TEMPLATE_KINDS } from '@/features/clinical/options';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import { ROUTES, routePath } from '@/routes/access';

const REQUIRED = ['id', 'name'];
const KEYS = ['isActive'] as const;
interface TemplateRow {
  id: number;
  name: string;
}
const pathOf = (row: TemplateRow) => routePath('templateEdit', { id: row.id });

/** `/setup/templates` (Catalog.Templates): the questions a visit asks, by speciality (spec §11). */
export default function TemplateListPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const report = useErrorReporter();
  const [refreshToken, refresh] = useReducer((count: number) => count + 1, 0);
  const [deleting, setDeleting] = useState<TemplateRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [filters, setFilter, clearFilters] = useSeededFilters(KEYS);
  const params = useMemo(() => compactParams({ isActive: boolParam(filters.isActive) }), [filters]);
  const columns = useMemo(
    () => [
      recordColumn<TemplateRow>('name', t('fields.name'), 300, pathOf),
      labelColumn('kind', t('templates.kind'), labels('templates.kinds', TEMPLATE_KINDS), 160),
      textColumn('speciality', t('doctors.speciality'), 220),
      // In use is what a template is expected to be: only the others say what they are.
      booleanBadgeColumn('isActive', t('common.status'), { trueLabel: t('common.active'), falseLabel: t('common.inactive'), usual: true }, 110),
      dateTimeColumn('createdAt', t('templates.created'), 170),
    ],
    [t],
  );
  const open = (row: TemplateRow) => navigate(pathOf(row));
  const remove = async (row: TemplateRow) => {
    setBusy(true);
    try {
      await apiDelete(API.TEMPLATES.DETAIL(row.id));
      toast.success(t('catalogs.deleted', { name: row.name }));
      refresh();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
      setDeleting(null);
    }
  };
  return (
    <>
      <ResourceListPage<TemplateRow>
        gridId="clinical-templates"
        apiUrl={API.TEMPLATES.LIST}
        i18nKey="templates"
        columns={columns}
        requiredFields={REQUIRED}
        additionalParams={params}
        refreshToken={refreshToken}
        exportFilename="clinical-templates"
        toolbar={
          <GridToolbar label={t('common.filters')}>
            <ChoiceFilter
              label={t('common.status')}
              options={[
                { value: 'true', label: t('common.active') },
                { value: 'false', label: t('common.inactive') },
              ]}
              value={filters.isActive}
              onChange={(value) => setFilter('isActive', value)}
            />
            <ClearFilters filtered={(filters.isActive) !== ''} onClear={clearFilters} />
          </GridToolbar>
        }
        actions={
          <Link to={ROUTES.templateNew.path} className={buttonClass('primary', 'sm')}>
            <Icon name="plus" size={14} />
            {t('templates.new')}
          </Link>
        }
        onOpen={open}
        onEdit={open}
        onDelete={setDeleting}
      />
      {deleting ? (
        <ConfirmDialog
          title={t('catalogs.deleteTitle', { name: deleting.name })}
          description={t('templates.deleteBody')}
          confirmLabel={t('common.delete')}
          pending={busy}
          onClose={() => setDeleting(null)}
          onConfirm={() => void remove(deleting)}
        />
      ) : null}
    </>
  );
}
