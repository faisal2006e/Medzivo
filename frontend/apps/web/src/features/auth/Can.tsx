import React from 'react';
import { useAuth } from '@/hooks/useAuth';
import type { PermissionRequirement } from '@/types/permissions';

export interface CanProps {
  /** One permission, or a list of which any one is enough. */
  permission: PermissionRequirement;
  children: React.ReactNode;
  /** Rendered instead when the user lacks the permission. Nothing by default. */
  fallback?: React.ReactNode;
}

/**
 * Shows its children only to a user holding the permission:
 *
 *   <Can permission={P.User.Create}><Button …>Add user</Button></Can>
 *
 * UX only — it hides what the API would refuse anyway (docs/06 §2).
 */
export function Can({ permission, children, fallback = null }: CanProps) {
  const { can } = useAuth();
  return <>{can(permission) ? children : fallback}</>;
}
