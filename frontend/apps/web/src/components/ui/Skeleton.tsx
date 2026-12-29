/** A flat shape where something is still loading. */
export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden />;
}

/**
 * What an edit page shows while its record loads: the lines of `FormSection`, its heading column and
 * its fields, so nothing moves when the real ones take their place. In a dialog only the fields.
 */
export function FormSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="@container max-w-4xl" aria-hidden>
      {Array.from({ length: Math.ceil(rows / 2) }, (_, section) => (
        <div
          key={section}
          className="grid gap-x-10 border-t border-rule pt-6 pb-8 first:border-t-0 first:pt-0 @3xl:grid-cols-[14rem_minmax(0,1fr)]"
        >
          <Skeleton className="hidden h-4 w-32 @3xl:block" />
          <div className="grid gap-x-5 gap-y-4 @lg:grid-cols-2">
            {Array.from({ length: 4 }, (__, field) => (
              <div key={field} className="space-y-2">
                <Skeleton className={field % 2 === 0 ? 'h-3 w-24' : 'h-3 w-32'} />
                <Skeleton className="h-9 w-full" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
