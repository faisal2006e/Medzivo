import { describe, expect, it } from 'vitest';
import { P } from '@/types/permissions';
import {
  MUST_CHANGE_PASSWORD_URL,
  MUST_SET_UP_MFA_URL,
  resolvePostLoginRedirect,
  sanitizeReturnUrl,
} from './redirect';

const user = (permissions: string[], mustChangePassword = false, mustSetUpMfa = false) => ({
  permissions,
  mustChangePassword,
  mustSetUpMfa,
});

describe('resolvePostLoginRedirect', () => {
  it('returns the requested URL when the user may open it', () => {
    expect(resolvePostLoginRedirect(user([P.User.View, P.Dashboard.View]), '/people/users')).toBe(
      '/people/users',
    );
  });

  it('keeps the query string and hash of a permitted return URL', () => {
    expect(
      resolvePostLoginRedirect(user([P.User.Update]), '/people/users/7/edit?tab=access#roles'),
    ).toBe('/people/users/7/edit?tab=access#roles');
  });

  it('falls back to /dashboard when the requested URL is not permitted', () => {
    expect(resolvePostLoginRedirect(user([P.Dashboard.View]), '/people/users')).toBe('/dashboard');
  });

  it('treats a static segment as its own page, not an id (/people/roles/new needs Role.Manage)', () => {
    expect(
      resolvePostLoginRedirect(user([P.Role.View, P.Dashboard.View]), '/people/roles/new'),
    ).toBe('/dashboard');
    expect(resolvePostLoginRedirect(user([P.Role.View]), '/people/roles/12')).toBe(
      '/people/roles/12',
    );
  });

  it('sends a user with Dashboard.View to /dashboard', () => {
    expect(resolvePostLoginRedirect(user([P.Dashboard.View, P.Encounter.Write]), null)).toBe(
      '/dashboard',
    );
  });

  it('asks a privileged user to set up the authenticator before anything else', () => {
    expect(
      resolvePostLoginRedirect(user([P.Dashboard.View], false, true), '/people/users'),
    ).toBe(MUST_SET_UP_MFA_URL);
    // The password an administrator chose comes first.
    expect(resolvePostLoginRedirect(user([P.Dashboard.View], true, true), null)).toBe(
      MUST_CHANGE_PASSWORD_URL,
    );
  });

  it('otherwise sends the user to the first page the navigation shows them', () => {
    expect(resolvePostLoginRedirect(user([P.Role.View, P.User.View]), null)).toBe('/people/users');
    expect(resolvePostLoginRedirect(user([P.Employee.View]), undefined)).toBe('/people/employees');
  });

  it('lands a user with no page at all on their profile', () => {
    expect(resolvePostLoginRedirect(user([]), null)).toBe('/profile');
  });

  it('forces the change-password form first when mustChangePassword is set', () => {
    expect(
      resolvePostLoginRedirect(user([P.Dashboard.View, P.User.View], true), '/people/users'),
    ).toBe(MUST_CHANGE_PASSWORD_URL);
    expect(MUST_CHANGE_PASSWORD_URL).toBe('/profile?mustChange=1');
  });

  it('ignores unknown pages and off-site return URLs', () => {
    expect(resolvePostLoginRedirect(user([P.Dashboard.View]), '/no-such-page')).toBe('/dashboard');
    expect(
      resolvePostLoginRedirect(user([P.Dashboard.View]), 'https://evil.example/dashboard'),
    ).toBe('/dashboard');
    expect(resolvePostLoginRedirect(user([P.Dashboard.View]), '//evil.example/dashboard')).toBe(
      '/dashboard',
    );
  });
});

describe('sanitizeReturnUrl', () => {
  it('accepts a same-origin path', () => {
    expect(sanitizeReturnUrl('/people/users?x=1')).toBe('/people/users?x=1');
  });

  it.each([
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    'people/users',
    '/login',
    '/login?returnUrl=/x',
    '',
  ])('refuses %j', (value) => {
    expect(sanitizeReturnUrl(value)).toBeNull();
  });

  it('refuses control characters', () => {
    expect(sanitizeReturnUrl('/people/users\n/x')).toBeNull();
  });
});
