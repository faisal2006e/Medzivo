import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderRoutes } from '@/test/render';
import { apiPath, ok, server } from '@/test/server';
import type { VitalSetDto } from '@/types/api';
import { P } from '@/types/permissions';
import { VitalsPanel } from './VitalsPanel';

const set = (over: Partial<VitalSetDto>): VitalSetDto => ({
  id: 1, measuredAt: '2026-12-28T10:00:00Z', systolic: 126, diastolic: 82, pulse: 78, temperatureC: null, respiratoryRate: null, spo2: null,
  weightKg: null, heightCm: null, bmi: null, glucoseMgDl: null, painScore: null, notes: null, recordedBy: 'Ali Raza', voidedAt: null, voidReason: null,
  ...over,
});

describe('a patient’s vitals', () => {
  it('says in words why a set is wrong, and offers to mark only the others', async () => {
    const user = userEvent.setup();
    server.use(
      http.get(apiPath('/patients/7/vitals'), () =>
        ok([set({ id: 2 }), set({ id: 1, systolic: 210, voidedAt: '2026-12-28T11:00:00Z', voidReason: 'The cuff was too small' })]),
      ),
    );
    renderRoutes([{ path: '/', element: <VitalsPanel patientId={7} /> }], {
      auth: fakeAuth(makeUser({ permissions: Object.values(P.Clinical) })),
    });
    expect(await screen.findByText(/The cuff was too small/)).toBeInTheDocument();
    expect(screen.getByText('210/82')).toBeInTheDocument();
    const menus = within(screen.getByRole('table')).getAllByRole('button');
    expect(menus).toHaveLength(1);
    await user.click(menus[0]!);
    expect(await screen.findByRole('menuitem', { name: 'Mark as wrong' })).toBeInTheDocument();
  });
});
