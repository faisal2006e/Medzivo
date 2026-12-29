import React from 'react';
import { useAuth } from '@/hooks/useAuth';
import ForbiddenPage from '@/pages/Forbidden';
import type { PermissionRequirement } from '@/types/permissions';

export interface RequirePermissionProps {
  /** One permission, or a list of which any one is enough. */
  permission: PermissionRequirement;
  children: React.ReactNode;
}

/**
 * A route guard that renders the 403 page, naming the missing permission, in
 * place of the page — never a silent redirect (docs/05 §2). The page's code is
 * not even loaded for a user who may not open it.
 */
export function RequirePermission({ permission, children }: RequirePermissionProps) {
  const { can } = useAuth();
  return can(permission) ? <>{children}</> : <ForbiddenPage permission={permission} />;
}
