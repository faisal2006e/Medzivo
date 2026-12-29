import React from 'react';

/**
 * A panel: something that is one object on the page, such as a table with its
 * heading or a list somebody works through. It has an outline and nothing else.
 *
 * Not for text that simply belongs to the page: that is a {@link Section}, which
 * has no box. Never a panel inside a panel.
 */
export function Card({ className = '', children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} className={`rounded-lg border border-rule bg-surface ${className}`}>
      {children}
    </div>
  );
}

export interface CardHeaderProps {
  title: React.ReactNode;
  hint?: React.ReactNode;
  actions?: React.ReactNode;
  /** A rule under the heading: for a table or a list, which would otherwise start without one. */
  divided?: boolean;
  /** Over a grid: its words start where the columns' do. */
  overGrid?: boolean;
  /** Heading level, so a card inside a section keeps the document outline honest. */
  as?: 'h2' | 'h3';
}

export function CardHeader({
  title,
  hint,
  actions,
  divided = false,
  overGrid = false,
  as: Heading = 'h2',
}: CardHeaderProps) {
  return (
    <div
      className={`flex flex-wrap items-start justify-between gap-x-4 gap-y-2 ${
        overGrid ? 'px-3 pointer-coarse:px-2.5' : 'px-5'
      } ${divided ? 'border-b border-rule py-3' : 'pt-4'}`}
    >
      <div className="min-w-0">
        {/* As high as the buttons beside it, so that both stand on one line. */}
        <Heading
          className={`flex items-center gap-2 text-base font-semibold text-ink ${actions ? 'min-h-8 pointer-coarse:min-h-10' : ''}`}
        >
          {title}
        </Heading>
        {hint ? <p className="mt-0.5 text-sm text-graphite-500">{hint}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export interface SectionProps {
  title: React.ReactNode;
  hint?: React.ReactNode;
  actions?: React.ReactNode;
  as?: 'h2' | 'h3';
  className?: string;
  children: React.ReactNode;
}

/**
 * A titled part of a page, with no box round it. Put several under one another
 * and each starts with a rule, which is all the separation they need.
 */
export function Section({
  title,
  hint,
  actions,
  as: Heading = 'h2',
  className = '',
  children,
}: SectionProps) {
  return (
    <section className={`border-t border-rule pt-5 pb-7 first:border-t-0 first:pt-0 ${className}`}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <Heading
            className={`flex items-center gap-2 text-md font-semibold text-ink ${actions ? 'min-h-8 pointer-coarse:min-h-10' : ''}`}
          >
            {title}
          </Heading>
          {hint ? <p className="mt-0.5 text-sm text-graphite-500">{hint}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}
