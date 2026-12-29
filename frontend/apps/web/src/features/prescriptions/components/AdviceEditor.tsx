import { useTranslation } from 'react-i18next';
import { IconButton } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { adviceRows, adviceText, adviceUrdu, COMMON_ADVICE, type AdviceRow } from '../urdu';

/** Advice line by line, English beside Urdu, so that the two never fall out of step. */
export function AdviceEditor({
  notes,
  notesUrdu,
  onChange,
}: {
  notes: string;
  notesUrdu: string;
  onChange: (text: { notes: string; notesUrdu: string }) => void;
}) {
  const { t } = useTranslation();
  const written = adviceRows(notes, notesUrdu);
  // There is always an empty line at the end to write the next one in.
  const rows = [...written, { english: '', urdu: '' }];
  const give = (next: AdviceRow[]) => onChange(adviceText(next));
  const change = (index: number, row: AdviceRow) => give(rows.map((one, at) => (at === index ? row : one)).slice(0, Math.max(written.length, index + 1)));
  const common = COMMON_ADVICE.filter((advice) => !written.some((row) => row.english === advice.english));
  return (
    <div className="space-y-2">
      {rows.map((row, index) => (
        // A line has no id: its place is who it is.
        // oxlint-disable-next-line react/no-array-index-key
        <div key={index} className="flex items-start gap-2">
          <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
            <Input
              aria-label={t('prescriptions.adviceLine', { number: index + 1 })}
              value={row.english}
              maxLength={300}
              // New English makes the old Urdu wrong: it is offered afresh, or left to be written.
              onChange={(english) => change(index, { english, urdu: adviceUrdu(english) })}
            />
            <Input
              aria-label={t('prescriptions.adviceLineUrdu', { number: index + 1 })}
              dir="rtl"
              lang="ur"
              value={row.urdu}
              maxLength={300}
              onChange={(urdu) => change(index, { ...row, urdu })}
            />
          </div>
          <IconButton disabled={index === written.length} size="sm" variant="ghost" icon="close" className="mt-0.5" label={t('prescriptions.removeAdvice', { number: index + 1 })} onClick={() => give(written.filter((_, at) => at !== index))} />
        </div>
      ))}
      <div className="max-w-sm">
        <Select
          aria-label={t('prescriptions.commonAdvice')}
          placeholder={t('prescriptions.commonAdvice')}
          value=""
          options={common.map(({ english }) => ({ value: english, label: english }))}
          onChange={(english) => give([...written, { english, urdu: adviceUrdu(english) }])}
        />
      </div>
    </div>
  );
}
