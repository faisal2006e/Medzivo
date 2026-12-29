import type { ReactNode } from 'react';

export const WIDTH = 'mx-auto w-full max-w-[72rem] px-5 sm:px-8';
/** The room above and below a part. */
export const SPACE = 'py-12 sm:py-16';
/** What a part is about, then the part: the same two columns from the top of the page to the bottom. */
export const SPLIT = 'grid gap-x-14 gap-y-6 lg:grid-cols-[19rem_minmax(0,1fr)]';

export function PartHeading({
  as: Heading,
  title,
  body,
}: {
  as: 'h2' | 'h3';
  title: string;
  body?: string;
}) {
  return (
    <div>
      <Heading
        className={`font-semibold text-balance text-ink ${Heading === 'h2' ? 'text-2xl' : 'text-md'}`}
      >
        {title}
      </Heading>
      {body ? (
        <p
          className={`max-w-xl text-md leading-relaxed text-graphite-700 ${Heading === 'h2' ? 'mt-3' : 'mt-1.5'}`}
        >
          {body}
        </p>
      ) : null}
    </div>
  );
}

/**
 * One part of the website, under a rule. A wide one, such as a table, takes the page and stands under
 * its words.
 */
export function Part({
  id,
  title,
  body,
  wide = false,
  rule = true,
  children,
}: {
  id: string;
  title: string;
  body?: string;
  wide?: boolean;
  /** Off where the part above already ends in an edge of its own. */
  rule?: boolean;
  children: ReactNode;
}) {
  return (
    <section id={id} className={`${WIDTH} scroll-mt-15`}>
      <div
        className={`${wide ? 'space-y-7' : SPLIT} ${rule ? 'border-t border-rule' : ''} ${SPACE}`}
      >
        <PartHeading as="h2" title={title} {...(body ? { body } : {})} />
        <div className="min-w-0">{children}</div>
      </div>
    </section>
  );
}
