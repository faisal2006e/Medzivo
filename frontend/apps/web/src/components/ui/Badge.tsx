import React from 'react';
import { Icon, type IconName } from './Icon';

/**
 * Status vocabulary: one hue per meaning. `mark` is active/approved/saved,
 * `flag` is pending/attention, `strike` is inactive/rejected/destructive, `pen`
 * is the accent, `ink` is emphatic neutral.
 */
export type Tone = 'neutral' | 'pen' | 'flag' | 'strike' | 'mark' | 'ink';

const BADGE_TONES: Record<Tone, string> = {
  neutral: 'bg-graphite-100 text-graphite-700',
  pen: 'bg-pen-100 text-pen-800',
  flag: 'bg-flag-100 text-flag-800',
  strike: 'bg-strike-100 text-strike-800',
  mark: 'bg-mark-100 text-mark-800',
  ink: 'bg-graphite-700 text-white',
};

export interface BadgeProps {
  tone?: Tone;
  icon?: IconName;
  children: React.ReactNode;
  className?: string;
}

/**
 * One word beside a title: the state of the record the page is about. In a table
 * use {@link StatusDot}; a column of tinted labels is louder than what it labels.
 */
export function Badge({ tone = 'neutral', icon, children, className = '' }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-sm px-1.5 py-px text-xs font-medium whitespace-nowrap ${BADGE_TONES[tone]} ${className}`}
    >
      {icon ? <Icon name={icon} size={12} /> : null}
      {children}
    </span>
  );
}

const DOT_TONES: Record<Tone, string> = {
  neutral: 'bg-graphite-400',
  pen: 'bg-pen-500',
  flag: 'bg-flag-400',
  strike: 'bg-strike-500',
  mark: 'bg-mark-500',
  ink: 'bg-graphite-800',
};

/** A dot and a word — for a status that belongs inline in prose or a table cell. */
export function StatusDot({
  tone = 'neutral',
  children,
}: {
  tone?: Tone;
  children: React.ReactNode;
}) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap text-graphite-800">
      <span className={`size-[7px] shrink-0 rounded-full ${DOT_TONES[tone]}`} aria-hidden />
      {children}
    </span>
  );
}

/** How a thing usually is ("Active"), said quietly in a list: no dot, so what is not as usual stands out. */
export function UsualState({ children }: { children: React.ReactNode }) {
  return <span className="text-graphite-500">{children}</span>;
}

/**
 * The document-status → tone map (docs/05 §5 "StatusBadge"), so every screen
 * colours a status the same way: a draft waits (flag), a signed or completed
 * record is done (mark), a cancelled one is out of play (neutral).
 */
export const STATUS_TONES: Record<string, Tone> = {
  active: 'neutral',
  inactive: 'neutral',
  locked: 'strike',
  system: 'ink',
  default: 'neutral',
  draft: 'flag',
  scheduled: 'neutral',
  requested: 'neutral',
  planned: 'neutral',
  booked: 'neutral',
  checkedIn: 'flag',
  inConsultation: 'pen',
  inProgress: 'flag',
  sampleCollected: 'flag',
  pendingReview: 'flag',
  resultEntered: 'flag',
  signed: 'mark',
  verified: 'mark',
  released: 'mark',
  dispensed: 'mark',
  completed: 'mark',
  amended: 'mark',
  noShow: 'strike',
  cancelled: 'neutral',
};

export function statusTone(status: string): Tone {
  return STATUS_TONES[status] ?? 'neutral';
}
