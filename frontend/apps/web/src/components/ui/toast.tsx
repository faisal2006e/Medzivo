import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, type IconName } from './Icon';

/**
 * Toasts.
 *
 * Never `window.alert`: it blocks the thread, cannot be styled and breaks the
 * design language. Bottom end corner, a colour AND a mark per kind (green is not
 * information a colour-blind user has), dismissible on click. Success and info
 * go after a few seconds; warnings and errors stay long enough to be read, and
 * none disappears while the pointer or focus is on it.
 *
 * They never lie on the buttons somebody wants next: where a row of them stands at
 * the foot of the window (`data-action-bar`), the messages stand above it.
 */

export type ToastKind = 'success' | 'error' | 'warning' | 'info';

interface Toast {
  id: number;
  message: string;
  kind: ToastKind;
}

export interface ToastApi {
  show: (message: string, kind?: ToastKind) => void;
  success: (message: string) => void;
  error: (message: string) => void;
  warning: (message: string) => void;
  info: (message: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const DURATION_MS: Record<ToastKind, number> = {
  success: 3_500,
  info: 3_500,
  warning: 7_000,
  error: 8_000,
};

/** Identical messages inside this window collapse into one — a grid retrying twice is one problem. */
const DEDUPE_MS = 1_500;

const STYLES: Record<ToastKind, { mark: string; icon: IconName }> = {
  success: { mark: 'text-mark-600', icon: 'checkCircle' },
  error: { mark: 'text-strike-600', icon: 'alert' },
  warning: { mark: 'text-flag-600', icon: 'alert' },
  info: { mark: 'text-graphite-500', icon: 'info' },
};

let nextId = 1;

const GAP = 16;

/** How far from the foot of the window the messages stand: above the buttons that are in their way. */
function clearOfButtons(box: HTMLElement): number {
  const { left, right } = box.getBoundingClientRect();
  let bottom = GAP;
  for (const bar of document.querySelectorAll('[data-action-bar]')) {
    const row = bar.getBoundingClientRect();
    // Hidden with its tab, beside the messages, or far above them.
    if (row.height === 0 || row.right <= left || row.left >= right) continue;
    if (row.bottom < window.innerHeight - 120 || row.top >= window.innerHeight) continue;
    bottom = Math.max(bottom, window.innerHeight - row.top + 8);
  }
  return Math.round(bottom);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  // Announced through two persistent live regions rather than roles on the toasts
  // themselves: a live region must exist before its text changes to be read out
  // reliably, and errors deserve to interrupt where news does not.
  const [announcement, setAnnouncement] = useState({ polite: '', assertive: '' });
  const recent = useRef(new Map<string, number>());
  const box = useRef<HTMLDivElement>(null);
  const [bottom, setBottom] = useState(GAP);

  // A dialog that opens or closes under a message moves the focus: then, and when the window changes.
  useLayoutEffect(() => {
    if (toasts.length === 0) return;
    const place = () => {
      if (box.current) setBottom(clearOfButtons(box.current));
    };
    place();
    document.addEventListener('focusin', place);
    window.addEventListener('resize', place);
    return () => {
      document.removeEventListener('focusin', place);
      window.removeEventListener('resize', place);
    };
  }, [toasts]);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const show = useCallback((message: string, kind: ToastKind = 'info') => {
    if (!message) return;
    const key = `${kind}:${message}`;
    const now = Date.now();
    if ((recent.current.get(key) ?? 0) > now - DEDUPE_MS) return;
    recent.current.set(key, now);
    const id = nextId++;
    setToasts((current) => [...current.slice(-4), { id, message, kind }]);
    setAnnouncement((current) =>
      kind === 'error' ? { ...current, assertive: message } : { ...current, polite: message },
    );
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      show,
      success: (message) => show(message, 'success'),
      error: (message) => show(message, 'error'),
      warning: (message) => show(message, 'warning'),
      info: (message) => show(message, 'info'),
    }),
    [show],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement.polite}
      </div>
      <div className="sr-only" aria-live="assertive" aria-atomic="true">
        {announcement.assertive}
      </div>
      <div
        ref={box}
        className="pointer-events-none fixed end-4 z-[60] flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2"
        // Measured, so it is a number and not a class.
        style={{ bottom }}
      >
        {toasts.map((toast) => (
          <ToastItem key={toast.id} toast={toast} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) {
  const { t } = useTranslation();
  const [paused, setPaused] = useState(false);
  const style = STYLES[toast.kind];

  useEffect(() => {
    if (paused) return;
    const timer = window.setTimeout(() => onDismiss(toast.id), DURATION_MS[toast.kind]);
    return () => window.clearTimeout(timer);
  }, [paused, toast.id, toast.kind, onDismiss]);

  return (
    <div
      data-toast={toast.kind}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className={`animate-rise pointer-events-auto flex items-start gap-2.5 rounded-lg border border-rule bg-surface px-3.5 py-3 text-start text-sm text-ink shadow-lg`}
    >
      <Icon name={style.icon} size={16} className={`mt-0.5 ${style.mark}`} />
      <span className="min-w-0 flex-1 break-words">{toast.message}</span>
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label={t('toast.dismiss')}
        className="-me-1 -mt-0.5 grid size-6 shrink-0 place-items-center rounded text-graphite-500 hover:bg-graphite-100 hover:text-ink"
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

export function useToast(): ToastApi {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside <ToastProvider>');
  return context;
}
