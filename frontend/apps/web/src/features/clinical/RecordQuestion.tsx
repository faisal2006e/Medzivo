import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ROUTES } from '@/routes/access';
import { useMyDoctor } from './useMyDoctor';

/** What is signed, verified or given to a patient. */
export type RecordKind = 'consultation' | 'prescription' | 'results' | 'document';

interface QuestionProps {
  of: RecordKind;
  patient: string;
  /** Which one: its number, or a document's title. */
  record: string;
  pending: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

/** Whose record it is and which one, before what happens to it: the mistake here is the wrong patient. */
export function About({
  patient,
  record,
  children,
}: {
  patient: string;
  record: string;
  children?: ReactNode;
}) {
  return (
    <>
      <p className="font-medium text-ink">{patient}</p>
      <p className="text-sm break-words text-graphite-500">{record}</p>
      {children ? <div className="mt-3 space-y-3">{children}</div> : null}
    </>
  );
}

/** Before every signature and every verification: whose it is, and what can no longer be changed. */
export function FinalDialog({
  of,
  patient,
  record,
  warning,
  ...rest
}: QuestionProps & { /** What speaks against it, said before anything else: an allergy. */ warning?: ReactNode }) {
  const { t } = useTranslation();
  const signs = of === 'consultation' || of === 'prescription';
  const doctor = useMyDoctor(signs).data;
  return (
    <ConfirmDialog
      {...rest}
      destructive={false}
      title={t(`clinical.final.titles.${of}`)}
      confirmLabel={t(signs ? 'encounters.sign' : 'labOrders.verify')}
      description={
        <About patient={patient} record={record}>
          {warning}
          <p>{t(`clinical.final.bodies.${of}`)}</p>
          {/* Only when the server says so: a list that did not load says nothing about a signature. */}
          {doctor && doctor.signatureUrl === null ? (
            <p className="text-sm text-graphite-600">
              {t('clinical.final.noSignature')}{' '}
              <Link
                to={ROUTES.profile.path}
                onClick={rest.onClose}
                className="text-pen-700 underline-offset-2 hover:underline"
              >
                {t('clinical.final.addSignature')}
              </Link>
            </p>
          ) : null}
        </About>
      }
    />
  );
}

/** Before a record is given to its patient, or taken back: who will see it, and where. */
export function GiveDialog({ of, back = false, patient, record, ...rest }: QuestionProps & { /** Take it back. */ back?: boolean }) {
  const { t } = useTranslation();
  return (
    <ConfirmDialog
      {...rest}
      destructive={false}
      title={t(`clinical.${back ? 'takeBackTitles' : 'giveTitles'}.${of}`)}
      confirmLabel={t(back ? 'clinical.takeBack' : 'clinical.release')}
      description={
        <About patient={patient} record={record}>
          <p>{back ? t('clinical.takeBackBody') : t(`clinical.giveBodies.${of}`)}</p>
        </About>
      }
    />
  );
}
