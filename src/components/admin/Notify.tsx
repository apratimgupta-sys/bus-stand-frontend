import { t } from 'i18next';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { Toast } from '@/components/Toast';

const NotifyContext = createContext<(text: string) => void>(() => {});

/** Shows a short confirmation ("Pass corrected.") after an admin change. A no-op outside a NotifyProvider. */
export const useNotify = (): ((text: string) => void) => useContext(NotifyContext);

/** Holds the Toast of an admin screen: a new message replaces the one showing. */
export function NotifyProvider({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState<{ n: number; text: string } | null>(null);
  const notify = useCallback((text: string) => setShown((s) => ({ n: (s?.n ?? 0) + 1, text })), []);
  const dismiss = useCallback(() => setShown(null), []);
  const value = useMemo(() => notify, [notify]);
  return (
    <NotifyContext.Provider value={value}>
      {children}
      {shown && (
        <Toast key={shown.n} onDismiss={dismiss} dismissLabel={t('pass.toastDismiss')}>
          {shown.text}
        </Toast>
      )}
    </NotifyContext.Provider>
  );
}
