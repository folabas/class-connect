'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Fetch data for a page, optionally re-polling, with a reload() for after
 * mutations. `key` identifies what is being fetched: change it (e.g. a new
 * join code) and the data is fetched afresh.
 */
export function useResource<T>(key: string, fetcher: () => Promise<T>, options: { intervalMs?: number } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [version, setVersion] = useState(0);
  const fetcherRef = useRef(fetcher);

  useEffect(() => {
    fetcherRef.current = fetcher;
  });

  useEffect(() => {
    let cancelled = false;
    const tick = () => {
      fetcherRef
        .current()
        .then((result) => {
          if (cancelled) return;
          setData(result);
          setError(null);
        })
        .catch((e: unknown) => {
          if (!cancelled) setError(e instanceof Error ? e : new Error(String(e)));
        });
    };
    tick();
    const timer = options.intervalMs ? setInterval(tick, options.intervalMs) : undefined;
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, [key, version, options.intervalMs]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { data, error, reload };
}
