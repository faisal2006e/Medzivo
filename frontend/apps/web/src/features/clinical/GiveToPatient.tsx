import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { GiveDialog, type RecordKind } from './RecordQuestion';

/**
 * Whether the patient has this record, and the one way to change that: among the buttons beside the
 * patient's name, on every record. It asks first, because the answer is seen outside the clinic.
 */
export function GiveToPatient({
  of,
  patient,
  record,
  given,
  primary = false,
  onAct,
}: {
  of: RecordKind;
  patient: string;
  record: string;
  given: boolean;
  /** Giving it is what is left to do on this page. */
  primary?: boolean;
  /** Sends the change and tells the user; settles once it is answered, whatever the answer. */
  onAct: (action: 'release' | 'withhold', said: string) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState<'release' | 'withhold' | null>(null);
  const [busy, setBusy] = useState(false);
  const act = async (action: 'release' | 'withhold') => {
    setBusy(true);
    await onAct(action, t(action === 'release' ? 'clinical.releasedDone' : 'clinical.withheldDone'));
    setBusy(false);
    setAsking(null);
  };
  return (
    <>
      {given ? <span className="ps-1 text-sm text-graphite-600">{t('clinical.released')}</span> : null}
      <Button
        size="sm"
        variant={primary && !given ? 'primary' : 'secondary'}
        onClick={() => setAsking(given ? 'withhold' : 'release')}
      >
        {t(given ? 'clinical.takeBack' : 'clinical.release')}
      </Button>
      {asking ? (
        <GiveDialog
          of={of}
          back={asking === 'withhold'}
          patient={patient}
          record={record}
          pending={busy}
          onConfirm={() => void act(asking)}
          onClose={() => setAsking(null)}
        />
      ) : null}
    </>
  );
}
