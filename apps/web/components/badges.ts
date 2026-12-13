import { useEffect, useState } from 'react';
export type Counts = { issues?: string; ambiguities?: string };
export const endpoint = '/api/v1/owner/operations/accounting/dashboard?range=';
export function useBadges(enabled = true) {
  const [counts, set] = useState<Counts>({});
  useEffect(() => {
    if (!enabled) return;
    const abort = new AbortController();
    function load() {
      if (document.hidden) return;
      void fetch(endpoint + 'badges', {
        cache: 'no-store',
        signal: abort.signal,
      })
        .then(async (r) => {
          if (!r.ok) throw Error();
          const data = (await r.json()) as Counts;
          if (!abort.signal.aborted) set(data);
        })
        .catch(() => {
          if (!abort.signal.aborted) set({});
        });
    }
    load();
    const timer = setInterval(load, 120000);
    window.addEventListener('fair-review', load);
    document.addEventListener('visibilitychange', load);
    return () => {
      clearInterval(timer);
      abort.abort();
      window.removeEventListener('fair-review', load);
      document.removeEventListener('visibilitychange', load);
    };
  }, [enabled]);
  return counts;
}
