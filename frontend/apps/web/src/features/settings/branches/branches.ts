import type { Column } from '@medicore/data-grid';
import type { TFunction } from 'i18next';
import { z } from 'zod';
import { API } from '@/api/endpoints';
import {
  booleanBadgeColumn,
  codeColumn,
  dateTimeColumn,
  labelColumn,
  textColumn,
} from '@/components/grid/columns';
import { blankToNull, createValidators } from '@/components/form/validation';
import { createMasterApi } from '@/features/masters/api';

/**
 * The clinic's branches: a surgery or a laboratory. One is the default, where a new record starts. A
 * branch with records cannot be deleted, and the default one can be neither deactivated nor deleted.
 */
export type BranchType = 'clinic' | 'laboratory';

export const BRANCH_TYPES: readonly BranchType[] = ['clinic', 'laboratory'];

export interface BranchListRow {
  id: number;
  code: string;
  name: string;
  type: BranchType;
  address: string | null;
  phone: string | null;
  isDefault: boolean;
  isActive: boolean;
  createdAt: string;
}

export type BranchDto = BranchListRow;

export interface SaveBranchRequest {
  code: string;
  name: string;
  type: BranchType;
  address: string | null;
  phone: string | null;
}

export const branchesApi = createMasterApi<BranchDto, SaveBranchRequest>('branches', API.BRANCHES);

export interface BranchFormValues {
  code: string;
  name: string;
  type: string;
  address: string;
  phone: string;
}

export const EMPTY_BRANCH: BranchFormValues = {
  code: '',
  name: '',
  type: 'clinic',
  address: '',
  phone: '',
};

export function branchSchema(t: TFunction) {
  const v = createValidators(t);
  return z.object({
    code: v.requiredText(20),
    name: v.requiredText(100),
    type: v.requiredSelect(),
    address: v.optionalText(500),
    phone: v.optionalText(30),
  });
}

export const branchToValues = (branch: BranchDto): BranchFormValues => ({
  code: branch.code,
  name: branch.name,
  type: branch.type,
  address: branch.address ?? '',
  phone: branch.phone ?? '',
});

export const toSaveBranch = (values: BranchFormValues): SaveBranchRequest => ({
  // Codes are identifiers people type into other systems: one case, no stray spaces.
  code: values.code.trim().toUpperCase(),
  name: values.name.trim(),
  type: values.type === 'laboratory' ? 'laboratory' : 'clinic',
  address: blankToNull(values.address),
  phone: blankToNull(values.phone),
});

export function branchTypeLabels(t: TFunction): Record<BranchType, string> {
  return { clinic: t('branches.types.clinic'), laboratory: t('branches.types.laboratory') };
}

/** Everything a branch says about itself fits one screen; when it was created is in the column menu. */
export function branchColumns(t: TFunction): Column[] {
  return [
    textColumn('name', t('branches.columns.name'), 200),
    codeColumn('code', t('branches.columns.code'), 100),
    labelColumn('type', t('branches.columns.type'), branchTypeLabels(t), 110),
    booleanBadgeColumn('isActive', t('branches.columns.status'), {
      trueLabel: t('common.active'),
      falseLabel: t('common.inactive'),
      usual: true,
    }),
    booleanBadgeColumn(
      'isDefault',
      t('branches.columns.default'),
      { trueLabel: t('common.default'), trueTone: 'neutral' },
      110,
    ),
    textColumn('phone', t('branches.columns.phone'), 150),
    textColumn('address', t('branches.columns.address'), 240),
    dateTimeColumn('createdAt', t('branches.columns.createdAt'), 165, { visible: false }),
  ];
}
