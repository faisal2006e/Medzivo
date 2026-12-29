import React, { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Icon } from '@/components/ui/Icon';
import { useAuth } from '@/hooks/useAuth';
import { ROUTES } from '@/routes/access';
import { initials } from '@/utils/text';

/** The menu's items, in order. */
function menuItems(menu: HTMLElement | null): HTMLElement[] {
  return Array.from(menu?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
}

/**
 * The account menu at the foot of the sidebar: who is signed in, their profile, and sign out.
 *
 * A menu button per the WAI-ARIA pattern: Enter, Space or ArrowDown opens it on
 * the first item, arrows move, Escape closes it back onto the button, and a
 * click or Tab elsewhere closes it.
 */
export function UserMenu() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const menuId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    menuItems(menuRef.current)[0]?.focus();
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target))
        setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  };

  const onMenuKey = (event: React.KeyboardEvent) => {
    const list = menuItems(menuRef.current);
    const index = list.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      list[(index + 1) % list.length]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      list[(index - 1 + list.length) % list.length]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      list[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      list[list.length - 1]?.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Tab') {
      close(false);
    }
  };

  const signOut = async () => {
    setSigningOut(true);
    try {
      await logout();
    } finally {
      setSigningOut(false);
    }
  };

  if (!user) return null;

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={t('topbar.accountMenu', { name: user.fullName })}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setOpen(true);
          }
        }}
        className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-start hover:bg-graphite-200/60"
      >
        <span
          aria-hidden
          className="grid size-7 shrink-0 place-items-center rounded-full bg-graphite-200 text-2xs font-medium text-graphite-800"
        >
          {initials(user.fullName)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm leading-tight font-medium text-ink">
            {user.fullName}
          </span>
          <span className="block truncate text-xs text-graphite-500">{user.role.name}</span>
        </span>
        <Icon name="expandAll" size={14} className="text-graphite-500" />
      </button>

      {open ? (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          tabIndex={-1}
          aria-label={t('topbar.accountMenuLabel')}
          onKeyDown={onMenuKey}
          className="animate-fade-in absolute start-0 bottom-full z-40 mb-1 w-full min-w-56 overflow-hidden rounded-lg border border-rule bg-surface py-1 shadow-lg"
        >
          <p role="none" className="truncate border-b border-rule-subtle px-3.5 py-2 text-xs text-graphite-500">
            {t('topbar.signedInAs', { username: user.username })}
          </p>
          <Link
            role="menuitem"
            to={ROUTES.profile.path}
            tabIndex={-1}
            onClick={() => close(false)}
            className="flex items-center gap-2.5 px-3.5 py-2 text-sm text-graphite-700 pointer-coarse:py-3 outline-none hover:bg-graphite-50 focus:bg-graphite-100"
          >
            {t('topbar.profile')}
          </Link>
          <button
            role="menuitem"
            type="button"
            tabIndex={-1}
            disabled={signingOut}
            onClick={() => void signOut()}
            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-start text-sm text-graphite-700 pointer-coarse:py-3 outline-none hover:bg-graphite-50 focus:bg-graphite-100 disabled:opacity-50"
          >
            {t('auth.signOut')}
          </button>
        </div>
      ) : null}
    </div>
  );
}
