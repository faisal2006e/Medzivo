import { describe, expect, it } from 'vitest';
import { P } from '@/types/permissions';
import { findRoute, isPathPermitted, routePath, ROUTES } from './access';

describe('route access table', () => {
  it('finds the page a path opens, static segments first', () => {
    expect(findRoute('/people/roles/new')).toBe(ROUTES.roleNew);
    expect(findRoute('/people/roles/5')).toBe(ROUTES.roleView);
    expect(findRoute('/people/users/5/edit?x=1')).toBe(ROUTES.userEdit);
    expect(findRoute('/nowhere')).toBeNull();
    // "new" is a page, not a patient or a prescription.
    expect(findRoute('/patients/new')).toBe(ROUTES.patientNew);
    expect(findRoute('/patients/12')).toBe(ROUTES.patientView);
    expect(findRoute('/patients/12/edit')).toBe(ROUTES.patientEdit);
    expect(findRoute('/patients/12/letters/new?encounterId=7')).toBe(ROUTES.letterNew);
    expect(findRoute('/prescriptions/new')).toBe(ROUTES.prescriptionNew);
    expect(findRoute('/prescriptions/3')).toBe(ROUTES.prescriptionView);
    expect(findRoute('/consultations/7')).toBe(ROUTES.encounterView);
    expect(findRoute('/laboratory/9')).toBe(ROUTES.labOrderView);
    expect(findRoute('/setup/templates/new')).toBe(ROUTES.templateNew);
  });

  it('checks a path against the permissions held', () => {
    expect(isPathPermitted('/people/employees/new', new Set([P.Employee.Manage]))).toBe(true);
    expect(isPathPermitted('/people/employees/new', new Set([P.Employee.View]))).toBe(false);
    // Any signed-in user may open their profile.
    expect(isPathPermitted('/profile', new Set())).toBe(true);
    // Reading prescriptions does not let anyone write one.
    expect(isPathPermitted('/prescriptions/5', new Set([P.Prescription.View]))).toBe(true);
    expect(isPathPermitted('/prescriptions/new', new Set([P.Prescription.View]))).toBe(false);
    // Knowing a patient does not open their clinical record.
    expect(isPathPermitted('/consultations/7', new Set([P.Patient.View]))).toBe(false);
    expect(isPathPermitted('/consultations/7', new Set([P.Clinical.View]))).toBe(true);
    // Settings lists: either settings permission opens them.
    expect(isPathPermitted('/settings/branches', new Set([P.Settings.Update]))).toBe(true);
    expect(isPathPermitted('/settings/branches', new Set([P.Patient.View]))).toBe(false);
  });

  it('fills route parameters', () => {
    expect(routePath('userEdit', { id: 42 })).toBe('/people/users/42/edit');
    expect(routePath('roleView', { id: 'a b' })).toBe('/people/roles/a%20b');
  });
});
