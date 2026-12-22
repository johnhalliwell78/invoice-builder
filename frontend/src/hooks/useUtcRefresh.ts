import { useEffect } from 'react';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';

/** Refresh the currently mounted view after sleep, tab changes and the UTC day boundary. */
export function useUtcRefresh(queryKey: QueryKey) {
  const client = useQueryClient();

  useEffect(() => {
    let timer: number;
    let waking = false;
    function schedule() {
      const midnight = new Date().setUTCHours(24, 0, 0, 0);
      timer = window.setTimeout(refresh, Math.max(0, midnight - Date.now()));
    }
    function refresh() {
      window.clearTimeout(timer);
      schedule();
      const active = { queryKey, exact: true, type: 'active' as const };
      // Refetch alone joins an initial GET, even when it predates the wake.
      void client.cancelQueries(active);
      void client.refetchQueries(active);
    }
    function wake() {
      // Collapse synchronous restore events only. Even a short timeout can miss
      // a separate focus after a payment commits in another tab.
      if (waking) return;
      waking = true;
      queueMicrotask(() => {
        waking = false;
      });
      refresh();
    }
    function onVisible() {
      if (document.visibilityState === 'visible') wake();
    }
    schedule();
    window.addEventListener('focus', wake);
    window.addEventListener('pageshow', wake);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', wake);
      window.removeEventListener('pageshow', wake);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [client, queryKey]);
}
