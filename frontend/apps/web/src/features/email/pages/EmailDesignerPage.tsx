import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { errorMessage, toApiError } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import { ConflictNotice, FormActions } from '@/components/form';
import { Button } from '@/components/ui/Button';
import { Section } from '@/components/ui/Card';
import { Checkbox } from '@/components/ui/Checkbox';
import { ErrorState } from '@/components/ui/ErrorState';
import { Field } from '@/components/ui/Field';
import { Icon } from '@/components/ui/Icon';
import { Input } from '@/components/ui/Input';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { Segmented } from '@/components/ui/Segmented';
import { FormSkeleton, Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/toast';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import { useTabTitle, useUnsavedChanges } from '@/tabs/hooks';
import { ErrorCode } from '@/types/envelope';
import { P } from '@/types/permissions';
import { emailApi } from '../api';
import { BlockRow, DropLine } from '../components/BlockRow';
import { BlockSettings } from '../components/BlockSettings';
import { ColourInput } from '../components/ColourInput';
import { PixelsInput } from '../components/PixelsInput';
import {
  BLOCK_KINDS,
  newBlock,
  startingBody,
  TEMPLATE_KINDS,
  type EmailBlock,
  type EmailBlockKind,
  type EmailPreviewDto,
  type EmailTemplateBody,
  type EmailTemplateDto,
  type EmailTemplateKind,
  type EmailTemplateStyle,
} from '../types';

/** What the server takes, and what an email program can still show. */
const NAME_MAX = 100;
const SUBJECT_MAX = 200;
const WIDTH = { min: 200, max: 1200 };

/** One block on the screen. Its key stays with it as it moves, so its line keeps the focus and what is typed in it. */
interface BlockLine {
  key: number;
  block: EmailBlock;
}

let lines = 0;
const lineOf = (block: EmailBlock): BlockLine => ({ key: ++lines, block });

interface Problems {
  name?: string;
  subject?: string;
  ready?: string;
  blocks?: string;
  /** By the key of the block whose address it is. */
  url?: { key: number; message: string };
}

/** The colours of the whole email, in the order they are seen from the outside in. */
const COLOURS = ['background', 'paper', 'ink', 'accent'] as const;

/**
 * `/settings/email-templates/:id`: designing an email (docs/33 §4).
 *
 * The email is a list of blocks: added from below the list, dragged about or moved from their menu,
 * and set in place. The preview beside it is **rendered by the server**, the same code that renders
 * what is actually sent, so the thing on the screen is the thing that arrives and not a browser's
 * idea of it.
 */
export default function EmailDesignerPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const report = useErrorReporter();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const { templateId } = useParams();
  const [search] = useSearchParams();
  const opened = templateId === 'new' || templateId === undefined ? null : Number(templateId);
  // A new template that was changed again while it was being saved stays on this page until that is
  // saved too: its own page would start from what the server has.
  const [created, setCreated] = useState<number | null>(null);
  const id = opened ?? created;
  const mayChange = can(P.Settings.Update);

  const kinds = useQuery({
    queryKey: queryKeys.emailTemplates.kinds(),
    queryFn: ({ signal }) => emailApi.kinds(signal),
    staleTime: 5 * 60_000,
  });

  const saved = useQuery({
    queryKey: queryKeys.emailTemplates.one(id ?? 0),
    queryFn: ({ signal }) => emailApi.get(id as number, signal),
    enabled: id !== null,
  });

  // Reports are the only thing a clinic sends by email today; an old link naming another kind starts one of those.
  const asked = search.get('kind') as EmailTemplateKind | null;
  const wanted = asked && TEMPLATE_KINDS.includes(asked) ? asked : 'report';
  const [kind, setKind] = useState<EmailTemplateKind>(wanted);
  const [name, setName] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [start] = useState(() => startingBody(wanted));
  const [subject, setSubject] = useState(start.subject);
  const [style, setStyleOf] = useState<EmailTemplateStyle>(start.style);
  const [blocks, setBlocks] = useState<BlockLine[]>(() => start.blocks.map(lineOf));
  const body = useMemo<EmailTemplateBody>(
    () => ({ subject, blocks: blocks.map((line) => line.block), style }),
    [subject, blocks, style],
  );
  // The design as it was last saved, or as a new one starts: what differs from it is unsaved.
  const design = written(kind, name, isActive, body);
  const [kept, setKept] = useState(design);
  /** Which version of it that is: saving over a newer one is refused. */
  const [version, setVersion] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [problems, setProblems] = useState<Problems>({});
  /** The key of the block whose settings are open. */
  const [chosen, setChosen] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [showing, setShowing] = useState<'design' | 'text'>('design');
  const [shown, setShown] = useState<EmailPreviewDto | null>(null);
  const dragging = useRef<{ from: number } | { add: EmailBlockKind } | null>(null);
  const [over, setOver] = useState<number | null>(null);

  const take = (template: EmailTemplateDto) => {
    setKind(template.kind);
    setName(template.name);
    setIsActive(template.isActive);
    setSubject(template.body.subject);
    setStyleOf(template.body.style);
    setBlocks(template.body.blocks.map(lineOf));
    setKept(
      written(template.kind, template.name, template.isActive, {
        subject: template.body.subject,
        blocks: template.body.blocks,
        style: template.body.style,
      }),
    );
    setVersion(template.rowVersion);
    setProblems({});
    setChosen(null);
    setLoaded(true);
  };
  useTabTitle(
    id === null
      ? t('email.designer.newTitle')
      : saved.data && (mayChange ? t('tabs.editing', { name: saved.data.name }) : saved.data.name),
  );
  const unsaved = design !== kept;
  useUnsavedChanges(unsaved && mayChange);

  const fields = useMemo(
    () => kinds.data?.find((one) => one.kind === kind)?.fields ?? [],
    [kinds.data, kind],
  );

  const preview = useMutation({ mutationFn: () => emailApi.preview(kind, body) });

  // A button or a picture just added has no address yet, and the server draws nothing without one.
  const unfinished = body.blocks.some(
    (one) =>
      (one.kind === 'button' || one.kind === 'image') && ['', 'https://'].includes(one.url ?? ''),
  );

  // The preview follows the design, a moment behind, so it is never a button somebody forgets. What
  // was drawn last stays until the next is ready.
  useEffect(() => {
    if (unfinished) return;
    const timer = setTimeout(() => preview.mutate(undefined, { onSuccess: setShown }), 400);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body, kind]);

  const save = useMutation({
    // What is sent is what counts as saved: an edit made meanwhile stays unsaved.
    onMutate: () => {
      setConflict(false);
      setProblems({});
      return { design, keys: blocks.map((line) => line.key) };
    },
    mutationFn: () =>
      id === null
        ? emailApi.create({ name, kind, body, isActive })
        : emailApi.update(id, {
            name,
            kind,
            body,
            isActive,
            rowVersion: version,
          }),
    onSuccess: (template, _, sent) => {
      setKept(sent.design);
      setVersion(template.rowVersion);
      setLoaded(true);
      queryClient.setQueryData(queryKeys.emailTemplates.one(template.id), template);
      // The first template of its kind is the one that goes out from now on.
      toast.success(
        id === null && template.isDefault
          ? t('email.designer.savedFirst')
          : t('email.designer.saved'),
      );
      // Its own page starts from what was saved, so it opens once nothing here is newer than that.
      if (opened === null) {
        if (design === sent.design)
          navigate(`/settings/email-templates/${template.id}`, { replace: true });
        else setCreated(template.id);
      }
      return queryClient.invalidateQueries({ queryKey: queryKeys.emailTemplates.all });
    },
    onError: (error, _, sent) => {
      const problem = toApiError(error);
      if (problem.code === ErrorCode.ConcurrencyConflict) {
        setConflict(true);
        return;
      }
      if (problem.code === ErrorCode.InvalidState && id === null && !isActive) {
        // Only the first of its kind is refused so: the server puts it in use as it is saved.
        setProblems({ ready: t('email.designer.firstIsUsed') });
        return;
      }
      report(error, () => {
        const found = placed(problem.fields ?? {}, sent?.keys ?? []);
        if (found === null) return false;
        setProblems(found);
        // The block it is about may be shut.
        if (found.url) setChosen(found.url.key);
        return true;
      });
    },
  });

  // The saved template onto the page it is designed on. What is there first may be a copy kept from
  // an earlier visit: a newer one read behind it takes its place, unless there is work to lose.
  const newer = saved.data !== undefined && saved.data.rowVersion !== version;
  if (id !== null && saved.data !== undefined && !save.isPending) {
    if (!loaded || (newer && !unsaved)) take(saved.data);
  }

  /** Somebody else's version onto the page, in place of what was changed here. */
  const loadLatest = async () => {
    try {
      const latest = await saved.refetch({ throwOnError: true });
      setConflict(false);
      if (latest.data) take(latest.data);
    } catch (error) {
      report(error);
    }
  };

  const setStyle = (patch: Partial<EmailTemplateStyle>) =>
    setStyleOf((current) => ({ ...current, ...patch }));

  /** An error is about what was sent: it goes once that is changed. */
  const clear = (problem: keyof Problems) =>
    setProblems((all) => (all[problem] === undefined ? all : { ...all, [problem]: undefined }));

  const base = useId();
  const lineId = (key: number) => `${base}-${key}`;
  const [moved, setMoved] = useState('');
  const say = (line: BlockLine, at: number, total: number) =>
    setMoved(
      t('email.designer.placed', {
        name: t(`email.designer.names.${line.block.kind}`),
        place: at + 1,
        total,
      }),
    );
  // A line that is moved in the page lets go of the focus: it is given back once it stands there.
  const holding = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const held = holding.current;
    holding.current = null;
    if (held?.isConnected && document.activeElement !== held) held.focus();
  }, [blocks]);

  const drop = (at: number) => {
    const held = dragging.current;
    letGo();
    if (held === null) return;
    const next = [...blocks];
    if ('add' in held) {
      const line = lineOf(newBlock(held.add));
      next.splice(at, 0, line);
      setChosen(line.key);
    } else {
      const [line] = next.splice(held.from, 1);
      if (line === undefined) return;
      next.splice(held.from < at ? at - 1 : at, 0, line);
      // A block opened before it was dragged stays open where it lands; the others stay shut.
      if (chosen !== line.key) setChosen(null);
    }

    setBlocks(next);
  };

  const letGo = () => {
    dragging.current = null;
    setOver(null);
  };

  const move = (index: number, by: -1 | 1) => {
    const next = [...blocks];
    const [line] = next.splice(index, 1);
    if (line === undefined) return;
    next.splice(index + by, 0, line);
    holding.current = document.activeElement as HTMLElement | null;
    setBlocks(next);
    say(line, index + by, next.length);
  };

  const add = (one: EmailBlockKind) => {
    const line = lineOf(newBlock(one));
    setBlocks([...blocks, line]);
    setChosen(line.key);
    say(line, blocks.length, blocks.length + 1);
  };

  /** The menu that took it out goes with it, so the focus moves to the line that stands there now. */
  const remove = (index: number) => {
    const next = blocks.filter((_, at) => at !== index);
    const beside = next[index] ?? next[index - 1];
    holding.current = document.getElementById(beside ? lineId(beside.key) : `${base}-add`);
    if (chosen === blocks[index]?.key) setChosen(null);
    setBlocks(next);
    setMoved('');
  };

  const parent = { to: '/settings/email-templates', label: t('email.list.title') };
  // Only what was never read: a later read that fails must not take the work off the screen.
  const failed = kinds.isLoadingError ? kinds : saved.isLoadingError ? saved : null;
  if (failed !== null) {
    return (
      <div className="space-y-6">
        <PageHeader parent={parent} title={t('email.designer.title')} />
        <ErrorState
          error={failed.error}
          onRetry={() => void failed.refetch()}
          retrying={failed.isFetching}
        />
      </div>
    );
  }
  if (kinds.isLoading || (id !== null && !loaded)) {
    return (
      <div className="space-y-6">
        <PageHeader parent={parent} title={<Skeleton className="h-7 w-56" />} />
        <FormSkeleton rows={4} />
      </div>
    );
  }

  const noName = name.trim() === '';
  // The one in use cannot be put aside: the server refuses it.
  const alwaysReady = saved.data?.isDefault === true && isActive;

  return (
    <div className="space-y-6">
      <PageHeader
        parent={parent}
        title={t(id === null ? 'email.designer.newTitle' : 'email.designer.title')}
        subtitle={
          saved.data ? (
            <span className="text-base font-medium text-ink">{saved.data.name}</span>
          ) : undefined
        }
      />

      {!mayChange ? (
        <Notice tone="neutral" className="max-w-4xl">
          {t('settings.form.readOnly')}
        </Notice>
      ) : null}
      {conflict ? (
        <div className="max-w-4xl">
          <ConflictNotice onLoad={() => void loadLatest()} />
        </div>
      ) : null}

      <div className="grid gap-x-10 gap-y-8 xl:grid-cols-[30.5rem_minmax(0,1fr)]">
        <div className="min-w-0 xl:max-w-2xl xl:border-e xl:border-rule xl:pe-10">
          <Section title={t('email.designer.details')}>
            <fieldset disabled={!mayChange} className="min-w-0 space-y-4">
              <Field
                label={t('email.designer.name')}
                required
                errors={problems.name ? [problems.name] : undefined}
              >
                <Input
                  value={name}
                  onChange={(value) => {
                    setName(value);
                    clear('name');
                  }}
                  maxLength={NAME_MAX}
                  autoComplete="off"
                />
              </Field>
              <Field
                label={t('email.designer.subject')}
                required
                hint={t('email.designer.subjectHint', { field: '{{report.name}}' })}
                errors={problems.subject ? [problems.subject] : undefined}
              >
                <Input
                  value={subject}
                  onChange={(value) => {
                    setSubject(value);
                    clear('subject');
                  }}
                  maxLength={SUBJECT_MAX}
                  autoComplete="off"
                />
              </Field>
              <div>
                <Checkbox
                  label={t('email.designer.inUse')}
                  hint={alwaysReady ? t('email.designer.inUseNow') : t('email.designer.inUseHint')}
                  checked={isActive}
                  onChange={(ready) => {
                    setIsActive(ready);
                    clear('ready');
                  }}
                  disabled={!mayChange || alwaysReady}
                  aria-invalid={problems.ready !== undefined}
                  aria-describedby={problems.ready ? `${base}-ready` : undefined}
                />
                <Problem id={`${base}-ready`} className="ms-6.5">
                  {problems.ready}
                </Problem>
              </div>
            </fieldset>
          </Section>

          <Section
            title={t('email.designer.blocks')}
            hint={mayChange ? t('email.designer.blocksHint') : t('email.designer.blocksHintView')}
          >
            {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
            <ul className="divide-y divide-rule-subtle border-t border-rule" onDragEnd={letGo}>
              {blocks.map((line, index) => (
                <BlockRow
                  key={line.key}
                  id={lineId(line.key)}
                  block={line.block}
                  open={line.key === chosen}
                  first={index === 0}
                  last={index === blocks.length - 1}
                  mayChange={mayChange}
                  target={over === index}
                  onToggle={() => setChosen(line.key === chosen ? null : line.key)}
                  onMove={(by) => move(index, by)}
                  onRemove={() => remove(index)}
                  onGrab={() => (dragging.current = { from: index })}
                  onOver={() => setOver(index)}
                  onDrop={() => drop(index)}
                >
                  <fieldset disabled={!mayChange} className="min-w-0">
                    <BlockSettings
                      block={line.block}
                      fields={fields}
                      accent={style.accent}
                      urlError={problems.url?.key === line.key ? problems.url.message : undefined}
                      onChange={(block) => {
                        setBlocks((all) =>
                          all.map((other) =>
                            other.key === line.key ? { ...other, block } : other,
                          ),
                        );
                        if (block.url !== line.block.url) clear('url');
                      }}
                    />
                  </fieldset>
                </BlockRow>
              ))}
              {/* The end of the email, for a block dropped below the last one. */}
              {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
              <li
                className={`relative ${mayChange ? 'min-h-4' : ''}`}
                onDragOver={(event) => {
                  event.preventDefault();
                  setOver(blocks.length);
                }}
                onDrop={() => drop(blocks.length)}
              >
                {over === blocks.length ? <DropLine /> : null}
                {blocks.length === 0 ? (
                  <p className="py-3 text-sm text-graphite-600">{t('email.designer.noBlocks')}</p>
                ) : null}
              </li>
            </ul>
            <Problem>{problems.blocks}</Problem>
            <p className="sr-only" aria-live="polite">
              {moved}
            </p>

            {mayChange ? (
              <>
                <h3 className="mt-4 text-sm font-medium text-graphite-800">
                  {t('email.designer.add')}
                </h3>
                <ul
                  aria-label={t('email.designer.add')}
                  className="mt-1 grid grid-cols-2 gap-x-6 sm:grid-cols-4"
                >
                  {BLOCK_KINDS.map((one, index) => (
                    <li key={one}>
                      <button
                        type="button"
                        id={index === 0 ? `${base}-add` : undefined}
                        draggable
                        onDragStart={() => (dragging.current = { add: one })}
                        onDragEnd={letGo}
                        onClick={() => add(one)}
                        className="flex min-h-8 w-full items-center text-start text-sm text-pen-700 underline-offset-2 hover:text-pen-900 hover:underline pointer-coarse:min-h-10"
                      >
                        {t(`email.designer.names.${one}`)}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </Section>

          <Section title={t('email.designer.look')}>
            <fieldset disabled={!mayChange} className="grid min-w-0 grid-cols-2 gap-x-5 gap-y-4">
              {COLOURS.map((one) => (
                <Field key={one} label={t(`email.designer.${one}`)}>
                  <ColourInput
                    value={style[one]}
                    onChange={(value) => setStyle({ [one]: value })}
                  />
                </Field>
              ))}
              <Field label={t('email.designer.width')} hint={t('email.designer.widthHint')} wide>
                <PixelsInput
                  value={style.width}
                  {...WIDTH}
                  onChange={(width) => setStyle({ width })}
                />
              </Field>
            </fieldset>
          </Section>

          {mayChange ? (
            <FormActions
              state={save.isPending ? 'saving' : unsaved ? 'unsaved' : id === null ? null : 'saved'}
              note={noName ? t('email.designer.missingName') : undefined}
            >
              <Button
                data-save
                variant="primary"
                busy={save.isPending}
                disabled={noName || (id !== null && !unsaved)}
                onClick={() => save.mutate()}
              >
                {t('common.save')}
              </Button>
            </FormActions>
          ) : null}
        </div>

        {/* On a wide screen the email stays beside what is being changed. */}
        <section
          aria-labelledby="email-preview"
          className="min-w-0 border-t border-rule pt-6 xl:sticky xl:top-0 xl:max-h-[calc(100dvh-4rem)] xl:self-start xl:overflow-y-auto xl:border-t-0 xl:pt-0"
        >
          <div className="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <div className="min-w-0">
              <h2 id="email-preview" className="text-md font-semibold text-ink">
                {t('email.designer.preview')}
              </h2>
              <p className="mt-0.5 text-sm break-words text-graphite-600">
                {shown === null
                  ? t('email.designer.previewing')
                  : t('email.designer.previewSubject', { subject: shown.subject })}
              </p>
              <p className="mt-0.5 text-xs text-graphite-500">{t('email.designer.previewHint')}</p>
            </div>
            <Segmented
              size="sm"
              label={t('email.designer.preview')}
              value={showing}
              onChange={setShowing}
              options={[
                { value: 'design', label: t('email.designer.design') },
                { value: 'text', label: t('email.designer.plain') },
              ]}
            />
          </div>

          {unfinished ? (
            <p className="mb-4 text-sm text-graphite-600">{t('email.designer.previewWaits')}</p>
          ) : preview.isError ? (
            <Notice
              tone="strike"
              live="alert"
              title={t('email.designer.previewFailed')}
              className="mb-4"
            >
              {errorMessage(preview.error)}
            </Notice>
          ) : null}

          {showing === 'design' ? (
            <iframe
              title={t('email.designer.preview')}
              className="h-144 w-full rounded-md border border-rule bg-white"
              sandbox=""
              srcDoc={shown?.html ?? ''}
            />
          ) : (
            <pre className="h-144 overflow-auto rounded-md border border-rule p-5 font-sans text-sm whitespace-pre-wrap text-ink">
              {shown?.text ?? ''}
            </pre>
          )}
        </section>
      </div>
    </div>
  );
}

/** The page as it would be saved, to compare with what was. */
function written(
  kind: EmailTemplateKind,
  name: string,
  isActive: boolean,
  body: EmailTemplateBody,
): string {
  return JSON.stringify([kind, name, isActive, body]);
}

/**
 * What the server refused, where it is on this page; null when some of it is about nothing shown
 * here, which is then said as a whole. A block is named by its place in what was sent.
 */
function placed(fields: Record<string, string[]>, keys: number[]): Problems | null {
  const entries = Object.entries(fields);
  if (entries.length === 0) return null;
  const found: Problems = {};
  for (const [path, messages] of entries) {
    const message = messages.join(' ');
    const key = keys[Number(/^blocks\[(\d+)\]\.url$/.exec(path)?.[1])];
    if (path === 'name' || path === 'subject' || path === 'blocks') found[path] = message;
    else if (key !== undefined) found.url ??= { key, message };
    else return null;
  }
  return found;
}

/** An error under something that is not a {@link Field}, said as one says it. */
function Problem({
  id,
  className = '',
  children,
}: {
  id?: string;
  className?: string;
  children: string | undefined;
}) {
  if (!children) return null;
  return (
    <p
      id={id}
      role="alert"
      className={`mt-1.5 flex items-start gap-1.5 text-sm text-strike-700 ${className}`}
    >
      <Icon name="alert" size={14} className="mt-[3px]" />
      <span>{children}</span>
    </p>
  );
}
