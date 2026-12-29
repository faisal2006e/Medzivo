import { useEffect, useMemo, useRef, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { checkFile, formatBytes } from '@/api/files';
import { FormInput, FormTextarea } from '@/components/form';
import { createValidators } from '@/components/form/validation';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { FormSection } from '@/components/ui/Field';
import { useToast } from '@/components/ui/toast';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import { P } from '@/types/permissions';
import { LOGO_RULE, useRemoveBusinessLogo, useSetBusinessLogo, useSettingsGroup } from '../api';
import { SettingsGroupsForm, type SavedGroups } from '../components/SettingsGroupsForm';

const GROUPS = ['business'] as const;
type Groups = (typeof GROUPS)[number];

interface BusinessFormValues {
  business: {
    name: string;
    legalName: string;
    address: string;
    phone: string;
    email: string;
    taxNumber: string;
  };
}

function schema(t: TFunction) {
  const v = createValidators(t);
  return z.object({
    business: z.object({
      name: v.requiredText(200),
      legalName: v.optionalText(200),
      address: v.optionalText(500),
      phone: v.optionalText(30),
      email: v.optionalEmail(256),
      taxNumber: v.optionalText(50),
    }),
  });
}

const blank = (value: string) => (value.trim() === '' ? null : value.trim());

function toValues({ business }: SavedGroups<Groups>): BusinessFormValues {
  return {
    business: {
      name: business.name,
      legalName: business.legalName ?? '',
      address: business.address ?? '',
      phone: business.phone ?? '',
      email: business.email ?? '',
      taxNumber: business.taxNumber ?? '',
    },
  };
}

function toGroups(values: BusinessFormValues): SavedGroups<Groups> {
  const { business } = values;
  return {
    business: {
      name: business.name.trim(),
      legalName: blank(business.legalName),
      address: blank(business.address),
      phone: blank(business.phone),
      email: blank(business.email),
      taxNumber: blank(business.taxNumber),
      // The server keeps the logo; it changes only through its own section.
      logoPath: null,
    },
  };
}

/**
 * `/settings/business` (Settings.View; changes with Settings.Update) — who the business is
 * (docs/16 §5): the name, address and tax number printed on the doctors' letter pads,
 * and the logo.
 */
export default function BusinessSettingsPage() {
  const { t } = useTranslation();
  const { refreshMe } = useAuth();
  const resolver = useMemo(() => zodResolver(schema(t)), [t]);
  return (
    <SettingsGroupsForm
      groups={GROUPS}
      title={t('settings.business.title')}
      toValues={toValues}
      toGroups={toGroups}
      resolver={resolver}
      savedMessage={t('settings.business.saved')}
      // The shell and every letter pad show the business's name.
      onSaved={() => refreshMe()}
      above={<LogoSection />}
    >
      {(form) => (
        <>
          <FormSection
            title={t('settings.business.sections.profile')}
            hint={t('settings.business.sections.profileHint')}
          >
            <FormInput
              control={form.control}
              name="business.name"
              label={t('settings.business.fields.name')}
              required
              maxLength={200}
              autoComplete="organization"
            />
            <FormInput
              control={form.control}
              name="business.legalName"
              label={t('settings.business.fields.legalName')}
              hint={t('settings.business.fields.legalNameHint')}
              maxLength={200}
            />
            <FormInput
              control={form.control}
              name="business.taxNumber"
              label={t('settings.business.fields.taxNumber')}
              maxLength={50}
            />
          </FormSection>

          <FormSection title={t('settings.business.sections.contact')}>
            <FormTextarea
              control={form.control}
              name="business.address"
              label={t('settings.business.fields.address')}
              rows={3}
              maxLength={500}
              wide
            />
            <FormInput
              control={form.control}
              name="business.phone"
              label={t('settings.business.fields.phone')}
              maxLength={30}
              autoComplete="tel"
            />
            <FormInput
              control={form.control}
              name="business.email"
              label={t('settings.business.fields.email')}
              maxLength={256}
              type="email"
              autoComplete="email"
            />
          </FormSection>
        </>
      )}
    </SettingsGroupsForm>
  );
}

/** The logo: previewed, replaced or removed at once; it is a file, not part of the form. */
function LogoSection() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const report = useErrorReporter();
  const business = useSettingsGroup('business');
  // The session carries the logo to the letter pads.
  const { refreshMe } = useAuth();
  const upload = useSetBusinessLogo();
  const remove = useRemoveBusinessLogo();
  const input = useRef<HTMLInputElement>(null);
  const [removing, setRemoving] = useState(false);
  // Removing the logo takes the button that asked for it away: the focus goes to the one beside it.
  const uploadButton = useRef<HTMLButtonElement>(null);
  const gone = useRef(false);
  useEffect(() => {
    if (removing || !gone.current) return;
    gone.current = false;
    uploadButton.current?.focus();
  }, [removing]);
  const editable = can(P.Settings.Update);
  const logoPath = business.data?.logoPath ?? null;

  const choose = async (file: File) => {
    const problem = checkFile(file, LOGO_RULE);
    if (problem === 'type') {
      toast.error(t('settings.business.logo.wrongType'));
      return;
    }
    if (problem === 'size') {
      toast.error(t('settings.business.logo.tooBig', { size: formatBytes(LOGO_RULE.maxBytes) }));
      return;
    }
    try {
      await upload.mutateAsync(file);
      // The logo is saved whether or not the session could be read again.
      await refreshMe().catch(() => undefined);
      toast.success(t('settings.business.logo.saved'));
    } catch (error) {
      report(error);
    }
  };

  const doRemove = async () => {
    try {
      await remove.mutateAsync();
      gone.current = true;
      await refreshMe().catch(() => undefined);
      toast.success(t('settings.business.logo.removed'));
    } catch (error) {
      report(error);
    } finally {
      setRemoving(false);
    }
  };

  return (
    <FormSection
      title={t('settings.business.logo.title')}
      hint={t('settings.business.logo.usedOn')}
      cols={1}
    >
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="grid h-24 w-44 shrink-0 place-items-center rounded-md border border-rule bg-surface p-2">
          {logoPath ? (
            <img
              src={`/media/${logoPath}`}
              alt={t('settings.business.logo.alt')}
              className="max-h-20 max-w-full object-contain"
            />
          ) : (
            <span className="text-sm text-graphite-500">{t('settings.business.logo.none')}</span>
          )}
        </div>
        {editable ? (
          <div className="min-w-0">
            <div className="flex flex-wrap gap-2">
              <Button
                ref={uploadButton}
                size="sm"
                busy={upload.isPending}
                onClick={() => input.current?.click()}
              >
                {logoPath
                  ? t('settings.business.logo.replace')
                  : t('settings.business.logo.upload')}
              </Button>
              {logoPath ? (
                <Button size="sm" variant="ghost" onClick={() => setRemoving(true)}>
                  {t('settings.business.logo.remove')}
                </Button>
              ) : null}
            </div>
            <input
              ref={input}
              type="file"
              className="hidden"
              accept={LOGO_RULE.types.join(',')}
              aria-label={t('settings.business.logo.upload')}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void choose(file);
              }}
            />
            <p className="mt-2 text-xs text-graphite-500">
              {t('settings.business.logo.rule', { size: formatBytes(LOGO_RULE.maxBytes) })}
            </p>
          </div>
        ) : null}
      </div>
      {removing ? (
        <ConfirmDialog
          title={t('settings.business.logo.confirmRemoveTitle')}
          description={t('settings.business.logo.confirmRemoveBody')}
          confirmLabel={t('settings.business.logo.remove')}
          destructive
          pending={remove.isPending}
          onConfirm={() => void doRemove()}
          onClose={() => setRemoving(false)}
        />
      ) : null}
    </FormSection>
  );
}
