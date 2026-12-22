import { useEffect, useState } from 'react';
import { previewTotals } from '@/api/invoices';
import type { amounts } from './values';

export function useDraftPreview(payload: ReturnType<typeof amounts> | null, delay = 300, attempt = 0) {
  const [preview, setPreview] = useState<{
    attempt: number;
    request: NonNullable<typeof payload>;
    totals: Awaited<ReturnType<typeof previewTotals>> | null;
  }>();

  useEffect(() => {
    if (!payload) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void previewTotals(payload, controller.signal).then(
        (totals) => {
          if (!controller.signal.aborted) setPreview({ attempt, request: payload, totals });
        },
        () => {
          if (!controller.signal.aborted) setPreview({ attempt, request: payload, totals: null });
        },
      );
    }, delay);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [payload, delay, attempt]);

  // Hide old totals on the very first render after an edit, before the debounce.
  return preview?.request === payload && preview.attempt === attempt ? preview.totals : undefined;
}
