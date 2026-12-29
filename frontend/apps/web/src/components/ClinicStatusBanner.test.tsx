import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { HostContext, SINGLE_CLINIC_HOST, type HostClinicDto } from '@/app/host';
import { bannerFor, daysBetween, ClinicStatusBanner } from './ClinicStatusBanner';

const TODAY = '2026-09-15';

function clinic(overrides: Partial<HostClinicDto>): HostClinicDto {
  return {
    code: 'greenfield',
    name: 'Greenfield Stores',
    status: 'active',
    trialEndsAt: null,
    paidUntil: null,
    readOnlyFrom: null,
    contact: null,
    ...overrides,
  };
}

describe('bannerFor', () => {
  it('says nothing for one clinic per installation, or a clinic that has paid', () => {
    expect(bannerFor(null, TODAY)).toBeNull();
    expect(bannerFor(clinic({ status: 'active', paidUntil: '2026-10-14' }), TODAY)).toBeNull();
  });

  it('counts the trial down, warning in its last three days and on its last', () => {
    expect(bannerFor(clinic({ status: 'trial', trialEndsAt: '2026-09-28' }), TODAY)).toEqual({
      tone: 'pen',
      kind: 'trial',
      days: 13,
    });
    expect(bannerFor(clinic({ status: 'trial', trialEndsAt: '2026-09-17' }), TODAY)).toEqual({
      tone: 'flag',
      kind: 'trial',
      days: 2,
    });
    expect(bannerFor(clinic({ status: 'trial', trialEndsAt: TODAY }), TODAY)).toEqual({
      tone: 'flag',
      kind: 'trialLastDay',
    });
  });

  it('warns of a missed payment, and says so once the clinic is read-only', () => {
    expect(bannerFor(clinic({ status: 'pastDue', readOnlyFrom: '2026-09-20' }), TODAY)?.kind).toBe(
      'pastDue',
    );
    expect(bannerFor(clinic({ status: 'readOnly' }), TODAY)).toEqual({
      tone: 'strike',
      kind: 'readOnly',
    });
  });

  it('counts whole calendar days, across months', () => {
    expect(daysBetween('2026-09-30', '2026-10-01')).toBe(1);
    expect(daysBetween('2026-10-01', '2026-09-30')).toBe(-1);
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2);
  });
});

describe('ClinicStatusBanner', () => {
  it('tells a past-due clinic the day it turns read-only', () => {
    render(
      <HostContext.Provider
        value={{
          mode: 'multi',
          kind: 'clinic',
          baseDomain: 'medicore.test',
          clinic: clinic({ status: 'pastDue', readOnlyFrom: '2099-01-20' }),
          authenticator: true,
        }}
      >
        <ClinicStatusBanner />
      </HostContext.Provider>,
    );
    expect(screen.getByRole('status')).toHaveTextContent(
      'Payment overdue: this clinic becomes read-only on 20/01/2099.',
    );
  });

  it('is an alert on a read-only clinic', () => {
    render(
      <HostContext.Provider
        value={{
          mode: 'multi',
          kind: 'clinic',
          baseDomain: 'medicore.test',
          clinic: clinic({ status: 'readOnly' }),
          authenticator: true,
        }}
      >
        <ClinicStatusBanner />
      </HostContext.Provider>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('You can look, print and export');
  });

  it('leads those who may pay to the Subscription page, and tells the others who to ask', () => {
    const host = {
      mode: 'multi',
      kind: 'clinic',
      baseDomain: 'medicore.test',
      clinic: clinic({ status: 'readOnly' }),
      authenticator: true,
    } as const;
    const { rerender } = render(
      <MemoryRouter>
        <HostContext.Provider value={host}>
          <ClinicStatusBanner subscriptionPath="/settings/subscription" />
        </HostContext.Provider>
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'See plans' })).toHaveAttribute(
      'href',
      '/settings/subscription',
    );

    rerender(
      <MemoryRouter>
        <HostContext.Provider value={host}>
          <ClinicStatusBanner />
        </HostContext.Provider>
      </MemoryRouter>,
    );
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Ask your administrator');
  });

  it('draws nothing with one clinic per installation', () => {
    const { container } = render(
      <HostContext.Provider value={SINGLE_CLINIC_HOST}>
        <ClinicStatusBanner />
      </HostContext.Provider>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
