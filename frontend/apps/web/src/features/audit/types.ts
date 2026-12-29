/** The audit log's wire shapes (docs/16 §4). */

/** A JSON value as stored on an audit row. */
export type AuditValue =
  string | number | boolean | null | AuditValue[] | { [key: string]: AuditValue };

export interface AuditLogDto {
  id: number;
  timestamp: string;
  userId: number | null;
  userName: string | null;
  /** Created · Updated · Deleted for record changes; Login, PermissionChanged, SettingsChanged… for events. */
  action: string;
  module: string;
  entityName: string | null;
  recordId: string | null;
  /** An update: only the fields that changed. A deletion: the record as it was. */
  oldValues: AuditValue | null;
  /** An update: the changed fields' new values. A creation: the new record. */
  newValues: AuditValue | null;
  ipAddress: string | null;
  userAgent: string | null;
  correlationId: string | null;
}

export interface AuditLogFacetsDto {
  modules: string[];
  actions: string[];
  entities: string[];
}

/** A row of grid `audit-logs`. */
export interface AuditLogListRow {
  id: number;
  timestamp: string;
  userId: number | null;
  userName: string | null;
  action: string;
  module: string;
  entityName: string | null;
  recordId: string | null;
  ipAddress: string | null;
  correlationId: string | null;
}
