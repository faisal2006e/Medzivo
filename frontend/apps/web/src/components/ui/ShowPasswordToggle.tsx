import { useTranslation } from 'react-i18next';
import { Checkbox } from './Checkbox';

/**
 * "Show password", for a phone or a shared computer, where a mistyped password is
 * otherwise a lockout waiting to happen.
 */
export function ShowPasswordToggle({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const { t } = useTranslation();
  return <Checkbox checked={checked} onChange={onChange} label={t('auth.showPassword')} />;
}
