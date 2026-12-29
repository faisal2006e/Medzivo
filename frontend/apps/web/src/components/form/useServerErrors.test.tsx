import { act, renderHook } from '@testing-library/react';
import { useForm } from 'react-hook-form';
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/api/client';
import { toFormPath, useServerErrors } from './useServerErrors';

interface Values {
  username: string;
  email: string;
  newPassword: string;
  permissionCodes: string[];
}

function setup(options?: Parameters<typeof useServerErrors<Values>>[1]) {
  return renderHook(() => {
    const form = useForm<Values>({
      defaultValues: {
        username: '',
        email: '',
        newPassword: '',
        permissionCodes: ['Sale.View', 'Sale.Void'],
      },
    });
    // Read during render, so React Hook Form re-renders this hook when errors change.
    const { errors } = form.formState;
    const apply = useServerErrors(form, options);
    return { form, apply, errors };
  });
}

const validation = (
  fields: Record<string, string[]>,
  code = 'VALIDATION_ERROR',
  statusCode = 400,
) => new ApiError({ code, statusCode, message: 'One or more fields are invalid.', fields });

describe('useServerErrors', () => {
  it('maps errors.fields onto the form fields and reports that all were mapped', () => {
    const { result } = setup();
    let mapped = false;
    act(() => {
      mapped = result.current.apply(
        validation({
          username: ['Username is required.'],
          email: ['Email is not valid.', 'Email is taken.'],
        }),
      );
    });

    expect(mapped).toBe(true);
    const errors = result.current.errors;
    expect(errors.username).toMatchObject({ type: 'server', message: 'Username is required.' });
    expect(errors.email?.message).toBe('Email is not valid. Email is taken.');
  });

  it('maps a 409 DUPLICATE the same way — it carries fields too', () => {
    const { result } = setup();
    act(() => {
      result.current.apply(validation({ username: ['That username is taken.'] }, 'DUPLICATE', 409));
    });
    expect(result.current.errors.username?.message).toBe('That username is taken.');
  });

  it('puts an indexed path on its array field (permissionCodes[2] → permissionCodes)', () => {
    const { result } = setup();
    let mapped = false;
    act(() => {
      mapped = result.current.apply(
        validation({ 'permissionCodes[5]': ['Unknown permission: Foo.Bar.'] }),
      );
    });
    expect(mapped).toBe(true);
    expect(result.current.errors.permissionCodes?.message).toBe('Unknown permission: Foo.Bar.');
  });

  it('returns false when a field is not on the form, and still maps the rest', () => {
    const { result } = setup();
    let mapped = true;
    act(() => {
      mapped = result.current.apply(
        validation({ username: ['Too short.'], roleId: ['Role is required.'] }),
      );
    });
    expect(mapped).toBe(false);
    expect(result.current.errors.username?.message).toBe('Too short.');
  });

  it('returns false for an error without field errors, or not an ApiError at all', () => {
    const { result } = setup();
    expect(
      result.current.apply(
        new ApiError({ code: 'IN_USE', statusCode: 422, message: 'Still in use.' }),
      ),
    ).toBe(false);
    expect(result.current.apply(new Error('boom'))).toBe(false);
  });

  it('follows a field map for a request field the form names differently', () => {
    const { result } = setup({ fieldMap: { password: 'newPassword' } });
    let mapped = false;
    act(() => {
      mapped = result.current.apply(
        validation({ password: ['Use at least 10 characters.'] }, 'PASSWORD_POLICY'),
      );
    });
    expect(mapped).toBe(true);
    expect(result.current.errors.newPassword?.message).toBe('Use at least 10 characters.');
  });

  it('converts server paths to form paths', () => {
    expect(toFormPath('lines[0].quantity')).toBe('lines.0.quantity');
    expect(toFormPath('username')).toBe('username');
  });
});
