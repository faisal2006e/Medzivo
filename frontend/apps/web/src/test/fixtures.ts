import type { MeDto, SessionDto } from '@/types/auth';
import { DEFAULT_REGIONAL } from '@/utils/format';

/** A signed-in user for tests: pass the permissions the scenario needs. */
export function makeUser(overrides: Partial<MeDto> = {}): MeDto {
  return {
    id: 1,
    username: 'admin',
    fullName: 'Super Admin',
    email: null,
    employeeId: null,
    role: { id: 1, name: 'Admin', isSuperAdmin: false },
    mustChangePassword: false,
    allBranches: true,
    branches: [{ id: 1, name: 'Main clinic', isDefault: true }],
    doctor: null,
    hasAuthenticator: false,
    mustSetUpMfa: false,
    permissions: [],
    settings: {
      business: { name: 'Riverside Clinic', logoPath: null },
      regional: DEFAULT_REGIONAL,
    },
    ...overrides,
  };
}

export function makeSession(
  overrides: Partial<SessionDto> = {},
  user: Partial<MeDto> = {},
): SessionDto {
  return {
    accessToken: 'access-token-1',
    expiresAt: '2026-09-13T08:30:00.000Z',
    user: makeUser(user),
    ...overrides,
  };
}
