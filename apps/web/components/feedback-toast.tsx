'use client';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

type Tone = 'success' | 'error' | 'info';
type Notice = { id: number; text: string; tone: Tone };
const duration = 6500;
const ToastContext = createContext<(text: string, tone?: Tone) => void>(
  () => undefined,
);

function ToastCard({ notice, close }: { notice: Notice; close: () => void }) {
  useEffect(() => {
    const timer = window.setTimeout(close, duration);
    return () => window.clearTimeout(timer);
  }, [close]);
  return (
    <div className={`catalog-toast toast-${notice.tone}`}>
      <div className="catalog-toast-body">
        <span className="catalog-toast-icon" aria-hidden="true">
          {notice.tone === 'success'
            ? '✓'
            : notice.tone === 'error'
              ? '!'
              : 'ℹ'}
        </span>
        <div role={notice.tone === 'error' ? 'alert' : 'status'}>
          {notice.tone === 'success' && <strong>عملیات موفق</strong>}
          <p>{notice.text}</p>
        </div>
        <button
          type="button"
          className="catalog-toast-close"
          aria-label="بستن اعلان"
          onClick={close}
        >
          ×
        </button>
      </div>
      <div className="catalog-toast-progress" aria-hidden="true" />
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<Notice | null>(null);
  const nextId = useRef(0);
  const viewport = useRef<HTMLDivElement>(null);
  const notify = useCallback((text: string, tone: Tone = 'info') => {
    if (text) setNotice({ id: ++nextId.current, text, tone });
  }, []);
  const close = useCallback(() => setNotice(null), []);
  useEffect(() => {
    const element = viewport.current;
    if (notice && element?.showPopover) {
      if (element.matches(':popover-open')) element.hidePopover();
      element.showPopover();
    } else if (element?.hidePopover) {
      element.hidePopover();
    }
  }, [notice]);
  return (
    <ToastContext.Provider value={notify}>
      {children}
      <div className="toast-viewport" ref={viewport} popover="manual">
        {notice && <ToastCard key={notice.id} notice={notice} close={close} />}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

export function ToastFeedback({
  text,
  tone = 'info',
}: {
  text: string;
  tone?: Tone;
}) {
  const notify = useToast();
  useEffect(() => {
    if (text) notify(text, tone);
  }, [notify, text, tone]);
  return null;
}
