import { t } from 'i18next';
import { useEffect, useRef, useState } from 'react';
import type { AdminFailure, AdminResult } from '@/repos/adminRepo';
import { useWriteGate } from './useWriteGate';

export interface FailureWords {
  conflict?: string;
  validation?: string;
  notFound?: string;
  /** Any other failure (default: "Could not save"). A void says that the void failed. */
  other?: string;
  /** Called for a failure that is not offline or a sleeping server (after the message is set). */
  onFailure?: (failure: AdminFailure) => void;
}

/**
 * One online-only save at a time, for the forms that change the server: offline and "server starting" go
 * to the write gate (notice, Retry), anything else becomes `error` text. A second click before the first
 * answer is dropped. `retry` repeats the last save.
 */
export function useSave() {
  const gate = useWriteGate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const alive = useRef(true);
  const last = useRef<(() => void) | null>(null);

  // StrictMode runs effect, cleanup, effect: the body must set the flag back to true.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  function save<T>(call: () => Promise<AdminResult<T>>, onOk: (value: T) => void, words: FailureWords = {}): void {
    last.current = () => save(call, onOk, words);
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    gate.clear();
    void call()
      .then((r) => {
        if (!alive.current) return;
        if (r.ok) return onOk(r.value);
        if (r.failure === 'offline') return gate.setNetFail(true);
        if (r.failure === 'starting') return gate.setStarting(true);
        const text =
          r.failure === 'conflict' ? words.conflict : r.failure === 'validation' ? words.validation : r.failure === 'notFound' ? words.notFound : words.other;
        setError(text ?? t('admin.saveFailed'));
        words.onFailure?.(r.failure);
      })
      .finally(() => {
        inFlight.current = false;
        if (alive.current) setBusy(false);
      });
  }

  return { gate, busy, error, setError, save, retry: () => last.current?.() };
}
