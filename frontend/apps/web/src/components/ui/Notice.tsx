import React from 'react';
import type { Tone } from './Badge';
import { Icon, type IconName } from './Icon';

const NOTICE_TONES: Record<Tone, { box: string; icon: IconName; mark: string }> = {
  neutral: { box: 'bg-graphite-50 text-graphite-700', icon: 'info', mark: 'text-graphite-500' },
  pen: { box: 'bg-pen-50 text-pen-900', icon: 'info', mark: 'text-pen-600' },
  flag: { box: 'bg-flag-50 text-flag-900', icon: 'alert', mark: 'text-flag-600' },
  strike: { box: 'bg-strike-50 text-strike-900', icon: 'alert', mark: 'text-strike-600' },
  mark: { box: 'bg-mark-50 text-mark-900', icon: 'checkCircle', mark: 'text-mark-600' },
  ink: { box: 'bg-graphite-800 text-graphite-50', icon: 'info', mark: 'text-graphite-300' },
};

export interface NoticeProps {
  tone?: Tone;
  title?: React.ReactNode;
  children?: React.ReactNode;
  actions?: React.ReactNode;
  /**
   * Announce it: `alert` for something that went wrong now, `status` for news.
   * Leave it out for static guidance that is simply part of the page.
   */
  live?: 'alert' | 'status';
  className?: string;
}

export function Notice({
  tone = 'neutral',
  title,
  children,
  actions,
  live,
  className = '',
}: NoticeProps) {
  const style = NOTICE_TONES[tone];
  return (
    <div
      {...(live ? { role: live } : {})}
      className={`flex gap-2.5 rounded-md px-3.5 py-2.5 text-sm ${style.box} ${className}`}
    >
      <Icon name={style.icon} size={16} className={`mt-0.5 ${style.mark}`} />
      {/* The button stands beside the words, and under them where that would squeeze them. */}
      <div className="flex min-w-0 flex-1 flex-wrap gap-x-3 gap-y-2">
        <div className="min-w-0 flex-[1_1_14rem]">
          {title ? <p className="font-medium">{title}</p> : null}
          {children ? <div className={title ? 'mt-0.5' : ''}>{children}</div> : null}
        </div>
        {actions ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
        ) : null}
      </div>
    </div>
  );
}
