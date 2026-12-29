import React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { IconButton } from './Button';
import { Icon } from './Icon';

export interface PageHeaderProps {
  title: React.ReactNode;
  /** Beside the title and the line under it: a patient's photo, 56px. */
  picture?: React.ReactNode;
  /** One line that tells somebody something: a count, who and when. Not a description of the page. */
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  /** On a record's page only: the list it came from, as the way back. */
  parent?: { to: string; label: React.ReactNode; onClick?: (event: React.MouseEvent) => void };
  /** Shows a Refresh button before the actions: fetches what the screen shows again (see useScreenRefresh). */
  onRefresh?: () => unknown;
  /** The Refresh button is busy while the screen's data is on its way. */
  refreshing?: boolean;
}

/** The top of a screen: where it came from, what it is, and what can be done to all of it. */
export function PageHeader({
  title,
  picture,
  subtitle,
  actions,
  parent,
  onRefresh,
  refreshing = false,
}: PageHeaderProps) {
  const { t } = useTranslation();
  const refresh = onRefresh ? (
    <IconButton
      icon="refresh"
      size="sm"
      label={t('common.refresh')}
      aria-busy={refreshing || undefined}
      disabled={refreshing}
      onClick={() => void onRefresh()}
      className={refreshing ? '[&_svg]:animate-spin' : ''}
    />
  ) : null;
  const heading = (
    <>
      {/* As tall as the buttons beside it, so a title stands in the same place on every page. */}
      <h1 className="text-xl leading-8 font-semibold text-balance text-ink pointer-coarse:py-1">
        {title}
      </h1>
      {subtitle ? <p className="mt-0.5 text-sm text-graphite-500">{subtitle}</p> : null}
    </>
  );
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        {parent ? (
          <Link
            to={parent.to}
            onClick={parent.onClick}
            className="mb-1 -ms-1 inline-flex items-center gap-0.5 text-sm text-graphite-500 hover:text-ink pointer-coarse:-mt-2.5 pointer-coarse:-mb-1.5 pointer-coarse:py-2.5 pointer-coarse:pe-3"
          >
            <Icon name="chevronLeft" size={16} />
            {parent.label}
          </Link>
        ) : null}
        {picture ? (
          <div className="flex items-start gap-4">
            {picture}
            <div className="min-w-0">{heading}</div>
          </div>
        ) : (
          heading
        )}
      </div>
      {/* The buttons wrap rather than push a narrow page sideways. */}
      {actions || refresh ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {refresh}
          {actions}
        </div>
      ) : null}
    </header>
  );
}
