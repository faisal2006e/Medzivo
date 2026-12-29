import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { API } from '@/api/endpoints';
import { lookup } from '@/api/lookup';
import { useAuth } from '@/hooks/useAuth';
import type { FieldSpec } from './FieldsDialog';

/** Lookups used all over the record: made once, so a dropdown only asks when it is searched. */
export const PATIENT_LOOKUP = lookup(API.PATIENTS.LOOKUP);
export const DOCTOR_LOOKUP = lookup(API.DOCTORS.LOOKUP);
export const DIAGNOSIS_LOOKUP = lookup(API.DIAGNOSES.LOOKUP);
export const LAB_TEST_LOOKUP = lookup(API.LAB_TESTS.LOOKUP);
export const BRANCH_LOOKUP = lookup(API.BRANCHES.LOOKUP);

/**
 * Where the person signed in works. With one branch nothing is asked: the record is made there. With
 * several, the question starts at their own default.
 */
export function useBranchField(): { field: FieldSpec[]; initial: string } {
  const { t } = useTranslation();
  const { user } = useAuth();
  return useMemo(() => {
    const branches = user?.branches ?? [];
    const initial = branches.find((branch) => branch.isDefault) ?? branches[0];
    return {
      initial: initial ? String(initial.id) : '',
      field:
        branches.length > 1
          ? [
              {
                name: 'branchId',
                label: t('fields.branch'),
                kind: 'select',
                required: true,
                options: branches.map((branch) => ({
                  value: String(branch.id),
                  label: branch.name,
                })),
              },
            ]
          : [],
    };
  }, [t, user]);
}
