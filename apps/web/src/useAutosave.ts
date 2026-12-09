import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from './api';

export type SaveStatus = { state: 'idle' | 'saving' | 'saved' | 'error'; error?: string };

type Options<T> = {
  value: T;
  /** Two values with the same key need no save. */
  keyOf: (value: T) => string;
  save: (value: T) => Promise<void>;
  enabled: boolean;
  delayMs?: number;
};

/**
 * Saves `value` `delayMs` after the last change. One save runs at a time; a change made while a save
 * is in flight is saved right after it. `flush()` saves now and resolves to whether everything is saved.
 * `markSaved(v)` records `v` as already stored (after loading, or after a server-side change).
 */
export function useAutosave<T>({ value, keyOf, save, enabled, delayMs = 800 }: Options<T>) {
  const [status, setStatus] = useState<SaveStatus>({ state: 'idle' });
  const latest = useRef(value);
  latest.current = value;
  const saveRef = useRef(save);
  saveRef.current = save;
  const keyRef = useRef(keyOf);
  keyRef.current = keyOf;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const savedKey = useRef<string | null>(null);
  const inFlight = useRef<Promise<boolean> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancel = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const flush = useCallback(async (): Promise<boolean> => {
    cancel();
    while (inFlight.current) await inFlight.current;
    const v = latest.current;
    const key = keyRef.current(v);
    if (key === savedKey.current) return true;
    const run = (async () => {
      setStatus({ state: 'saving' });
      try {
        await saveRef.current(v);
        savedKey.current = key;
        setStatus({ state: 'saved' });
        return true;
      } catch (e) {
        setStatus({ state: 'error', error: errorMessage(e) });
        return false;
      }
    })();
    inFlight.current = run;
    try {
      return await run;
    } finally {
      inFlight.current = null;
    }
  }, [cancel]);

  const markSaved = useCallback(
    (v: T) => {
      cancel();
      savedKey.current = keyRef.current(v);
    },
    [cancel],
  );

  const key = keyOf(value);
  useEffect(() => {
    if (!enabled || savedKey.current === null || key === savedKey.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      void flush();
    }, delayMs);
    return cancel;
  }, [key, enabled, delayMs, flush, cancel]);

  // Leaving the page within the delay still saves the last change.
  useEffect(
    () => () => {
      const dirty = savedKey.current !== null && keyRef.current(latest.current) !== savedKey.current;
      if (enabledRef.current && dirty) void flush();
    },
    [flush],
  );

  return { status, flush, markSaved, cancel };
}
