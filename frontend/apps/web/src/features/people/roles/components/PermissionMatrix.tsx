import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Checkbox } from '@/components/ui/Checkbox';
import { Icon } from '@/components/ui/Icon';
import type { PermissionDto, PermissionGroupDto } from '../types';

export interface PermissionMatrixProps {
  /** The catalog, grouped by module (`GET /api/permissions`). */
  groups: PermissionGroupDto[];
  /** The codes the role holds. */
  value: string[];
  onChange: (codes: string[]) => void;
  /** A system role, or a user without Role.Manage: shown, not editable. */
  readOnly?: boolean;
  /**
   * Whether the signed-in user may GRANT a code — the API refuses to let anyone
   * grant a permission they do not hold themselves (403). An unticked code they
   * cannot grant is disabled; one the role already has can still be removed.
   */
  canGrant?: (code: string) => boolean;
}

/**
 * The permissions of a role as one table: a row per module, its name (whose box ticks or clears
 * all of it, mixed when part of it is ticked) and count down the left edge, and beside it what
 * the module lets somebody do, in words. The codes are for administrators who know them: in the
 * tooltip and in each box's accessible name.
 */
export function PermissionMatrix({
  groups,
  value,
  onChange,
  readOnly = false,
  canGrant,
}: PermissionMatrixProps) {
  const { t } = useTranslation();
  const noteId = useId();
  const held = new Set(value);
  const total = groups.reduce((sum, group) => sum + group.permissions.length, 0);
  const grantable = (code: string) => !canGrant || canGrant(code);
  const blocked = (code: string) => !readOnly && !held.has(code) && !grantable(code);
  const anyBlocked = groups.some((group) => group.permissions.some(({ code }) => blocked(code)));

  const setCodes = (codes: Set<string>) => {
    // Catalog order, then anything the role holds that the catalog no longer lists.
    const ordered = groups
      .flatMap((group) => group.permissions.map((permission) => permission.code))
      .filter((code) => codes.has(code));
    const orphans = [...codes].filter((code) => !ordered.includes(code));
    onChange([...ordered, ...orphans]);
  };

  const toggle = (code: string, checked: boolean) => {
    const next = new Set(held);
    if (checked) next.add(code);
    else next.delete(code);
    setCodes(next);
  };

  const toggleModule = (group: PermissionGroupDto) => {
    const next = new Set(held);
    const codes = group.permissions.map((permission) => permission.code);
    const allHeld = codes.every((code) => held.has(code) || !grantable(code));
    if (allHeld) codes.forEach((code) => next.delete(code));
    else codes.filter(grantable).forEach((code) => next.add(code));
    setCodes(next);
  };

  return (
    <div className="@container">
      <p className="text-sm text-graphite-700 tabular-nums" aria-live="polite">
        {t('roles.matrix.summary', { count: held.size, total })}
      </p>
      {anyBlocked ? (
        <p id={noteId} className="mt-1 text-sm text-graphite-500">
          {t('roles.matrix.cannotGrant')}
        </p>
      ) : null}
      <div className="mt-4">
        {groups.map((group) => (
          <ModuleRow
            key={group.module}
            group={group}
            held={held}
            readOnly={readOnly}
            blocked={blocked}
            noteId={noteId}
            onToggle={toggle}
            onToggleModule={() => toggleModule(group)}
          />
        ))}
      </div>
    </div>
  );
}

function ModuleRow({
  group,
  held,
  readOnly,
  blocked,
  noteId,
  onToggle,
  onToggleModule,
}: {
  group: PermissionGroupDto;
  held: ReadonlySet<string>;
  readOnly: boolean;
  blocked: (code: string) => boolean;
  noteId: string;
  onToggle: (code: string, checked: boolean) => void;
  onToggleModule: () => void;
}) {
  const { t } = useTranslation();
  const selected = group.permissions.filter((permission) => held.has(permission.code)).length;
  const count = group.permissions.length;
  const all = count > 0 && selected === count;
  // The legend and the box's own name say the module; what is drawn is for the eye.
  const name = (
    <span aria-hidden className="font-semibold">
      {group.module}
    </span>
  );

  return (
    // A fieldset: the module's name (its legend) names every checkbox inside it.
    <fieldset className="min-w-0 border-t border-rule py-4">
      <legend className="sr-only">{group.module}</legend>
      <div className="grid gap-x-10 gap-y-3 @3xl:grid-cols-[14rem_minmax(0,1fr)]">
        <div className="flex items-start justify-between gap-3 @3xl:block">
          {readOnly ? (
            <p className="text-sm text-ink">{name}</p>
          ) : (
            <Checkbox
              checked={all}
              indeterminate={selected > 0 && !all}
              onChange={onToggleModule}
              label={
                <>
                  {name}
                  <span className="sr-only">
                    {t('roles.matrix.selectModule', { module: group.module })}
                  </span>
                </>
              }
            />
          )}
          <p
            className={`text-xs leading-5 text-graphite-500 tabular-nums ${readOnly ? '' : '@3xl:ms-6.5'}`}
            data-testid={`module-count-${group.module}`}
          >
            {t('roles.matrix.count', { selected, count })}
          </p>
        </div>
        <ul className="grid grid-cols-1 content-start gap-x-5 gap-y-2.5 @lg:grid-cols-2 pointer-coarse:gap-y-0">
          {group.permissions.map((permission) => (
            <li key={permission.code} title={permission.code}>
              {readOnly ? (
                <ReadOnlyPermission permission={permission} held={held.has(permission.code)} />
              ) : (
                <Checkbox
                  checked={held.has(permission.code)}
                  disabled={blocked(permission.code)}
                  onChange={(next) => onToggle(permission.code, next)}
                  label={<PermissionName permission={permission} />}
                  {...(blocked(permission.code) ? { 'aria-describedby': noteId } : {})}
                />
              )}
            </li>
          ))}
        </ul>
      </div>
    </fieldset>
  );
}

function PermissionName({ permission }: { permission: PermissionDto }) {
  return (
    <>
      {permission.description}
      <span className="sr-only"> ({permission.code})</span>
    </>
  );
}

/** A role nobody edits here is read, not filled in: a tick or a dash instead of a faded box. */
function ReadOnlyPermission({ permission, held }: { permission: PermissionDto; held: boolean }) {
  return (
    <label
      className={`flex items-start gap-2.5 text-sm ${held ? 'text-ink' : 'text-graphite-500'}`}
    >
      <input type="checkbox" checked={held} disabled readOnly className="sr-only" />
      <Icon
        name={held ? 'check' : 'minus'}
        className={`mt-0.5 shrink-0 ${held ? 'text-mark-700' : 'text-graphite-400'}`}
      />
      <span className="min-w-0">
        <PermissionName permission={permission} />
      </span>
    </label>
  );
}
