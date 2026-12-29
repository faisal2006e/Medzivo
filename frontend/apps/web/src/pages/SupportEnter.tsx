import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router';
import { errorMessage, toApiError } from '@/api/client';
import { MedzivoLogo } from '@/components/brand/MedzivoLogo';
import { buttonClass } from '@/components/ui/Button';
import { Notice } from '@/components/ui/Notice';
import { SignedOutPage } from '@/layouts/SignedOutPage';
import { Spinner } from '@/components/ui/Spinner';
import { resolvePostLoginRedirect } from '@/features/auth/redirect';
import {
  exchangeSupportCode,
  forgetSupportVisitEnded,
  supportVisitEnded,
  takeSupportCode,
} from '@/features/auth/supportVisit';
import { useAuth } from '@/hooks/useAuth';
import { ErrorCode } from '@/types/envelope';

type Outcome =
  | { kind: 'opening' }
  | { kind: 'used' }
  | { kind: 'ended' }
  | { kind: 'incomplete' }
  | { kind: 'failed'; message: string };

/** What the page shows before anything is exchanged: the code, the end of a visit, or a broken link. */
function firstOutcome(code: string | null): Outcome {
  if (code) return { kind: 'opening' };
  return supportVisitEnded() ? { kind: 'ended' } : { kind: 'incomplete' };
}

/**
 * `/support` — where a Medzivo Support visit's link opens (docs/27). The code in the address is
 * exchanged once for a session as the clinic's Medzivo Support account, and the clinic opens on the
 * Super Admin's landing page. A used or out-of-date link, or the end of a visit, is said plainly —
 * support signs in only through the admin portal, never through the clinic's sign-in page.
 */
export default function SupportEnterRoute() {
  // A new link opened in the same tab changes only the fragment: the page starts again for it.
  const { hash } = useLocation();
  return <SupportEnterPage key={hash} />;
}

function SupportEnterPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { enterSupport } = useAuth();
  const [code] = useState(takeSupportCode);
  const [outcome, setOutcome] = useState<Outcome>(() => firstOutcome(code));

  useEffect(() => {
    // Said once: the next time anyone opens this page, the end of that visit is old news.
    forgetSupportVisitEnded();
    if (!code) return;
    let cancelled = false;
    exchangeSupportCode(code, enterSupport).then(
      (user) => {
        if (!cancelled) navigate(resolvePostLoginRedirect(user, null), { replace: true });
      },
      (error: unknown) => {
        if (cancelled) return;
        setOutcome(
          toApiError(error).code === ErrorCode.SupportLinkInvalid
            ? { kind: 'used' }
            : { kind: 'failed', message: errorMessage(error) },
        );
      },
    );
    return () => {
      cancelled = true;
    };
  }, [code, enterSupport, navigate]);

  return (
    <SignedOutPage brand={<MedzivoLogo size={34} />}>
      <h1 className="mb-4 text-lg font-semibold text-ink">{t('support.enter.title')}</h1>
          {outcome.kind === 'opening' ? (
            <output className="flex items-center justify-center gap-2 py-4 text-sm text-graphite-500">
              <Spinner />
              {t('support.enter.opening')}
            </output>
          ) : (
            <div className="space-y-5">
              <Notice
                tone={outcome.kind === 'ended' ? 'neutral' : 'flag'}
                live="alert"
                title={t(
                  outcome.kind === 'used'
                    ? 'support.enter.usedTitle'
                    : outcome.kind === 'ended'
                      ? 'support.enter.endedTitle'
                      : outcome.kind === 'incomplete'
                        ? 'support.enter.incompleteTitle'
                        : 'support.enter.failedTitle',
                )}
              >
                {outcome.kind === 'failed'
                  ? outcome.message
                  : t(
                      outcome.kind === 'used'
                        ? 'support.enter.usedBody'
                        : outcome.kind === 'ended'
                          ? 'support.enter.endedBody'
                          : 'support.enter.incompleteBody',
                    )}
              </Notice>
              <Link to="/login" replace className={`${buttonClass('secondary')} w-full`}>
                {t('support.enter.signIn')}
              </Link>
            </div>
          )}
    </SignedOutPage>
  );
}
