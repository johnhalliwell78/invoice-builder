import { useLayoutEffect, useMemo, useState } from 'react';
import {
  hashKey,
  useQueryClient,
  type QueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import type { CashActivity, Range } from '@/api/cashActivity';
import { cashActivityKey } from '@/hooks/useCashActivity';
import { useAuthStore } from '@/store/authStore';
import { projectReceipts } from './statement/protocol';
import type {
  Counts,
  Delimiter,
  Mapping,
  ErrorCode,
  Page,
  Slice,
  WorkerReply,
  WorkerRequest,
} from './statement/protocol';

export type Report = Pick<UseQueryResult<CashActivity>, 'refetch' | 'isFetching'>;
export type ReviewState =
  | { status: 'idle' }
  | { status: 'loading'; preview?: boolean }
  | { status: 'error'; code: ErrorCode | 'REPORT'; record?: number }
  | { status: 'ready'; runId: number; counts: Counts; slice: Slice; readAt: string };

function coordinator(
  client: QueryClient,
  session: number,
  range: Range,
  refetch: Report['refetch'],
  update: React.Dispatch<React.SetStateAction<ReviewState>>,
) {
  const queryKey = cashActivityKey(range);
  const hash = hashKey(queryKey);
  let mounted = false;
  let generation = 0;
  let requestId = 0;
  let source: { file: File; mapping?: Mapping } | undefined;
  let worker: Worker | undefined;
  let pending = false;

  function active() {
    return mounted && session === useAuthStore.getState().session;
  }

  function retire() {
    ++generation;
    worker?.terminate();
    worker = undefined;
    requestId = 0;
  }

  function release() {
    retire();
    source = undefined;
    if (pending) {
      pending = false;
      void client.cancelQueries({ queryKey, exact: true });
    }
  }

  function fail(code: ErrorCode | 'REPORT', record?: number) {
    release();
    update({ status: 'error', code, record });
  }

  function launch(
    message: Extract<WorkerRequest, { type: 'preview' | 'start' }>,
    receive: (data: WorkerReply) => void,
  ) {
    const { runId } = message;
    const current = () => active() && runId === generation;
    try {
      worker = new Worker(new URL('./statement/statement.worker.ts', import.meta.url), {
        type: 'module',
      });
      const onFailure = (event: Event) => {
        event.preventDefault();
        if (current()) fail('WORKER');
      };
      worker.onerror = onFailure;
      worker.onmessageerror = onFailure;
      worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
        if (!current() || data.runId !== runId) return;
        if (data.type === 'error') fail(data.code, data.record);
        else receive(data);
      };
      worker.postMessage(message);
    } catch {
      fail('WORKER');
    }
  }

  function preview(file: File, delimiter: Delimiter, onHeaders: (headers: string[]) => void) {
    if (!active()) return;
    release();
    update({ status: 'loading', preview: true });
    launch({ type: 'preview', runId: generation, file, delimiter }, (data) => {
      if (data.type !== 'preview') return;
      retire();
      update({ status: 'idle' });
      onHeaders(data.headers);
    });
  }

  function compare(snapshot: CashActivity | undefined) {
    retire();
    if (!source || !snapshot || snapshot.from !== range.from || snapshot.to !== range.to) {
      fail('REPORT');
      return;
    }
    launch(
      {
        type: 'start',
        runId: generation,
        ...source,
        range,
        receipts: projectReceipts(snapshot.events),
      },
      (data) => {
        if (data.type === 'ready' && !requestId) {
          update({
            status: 'ready',
            runId: data.runId,
            counts: data.counts,
            slice: data.slice,
            readAt: snapshot.readAt,
          });
        }
        if (data.type === 'page' && data.requestId === requestId) {
          update((state) => (state.status === 'ready' ? { ...state, slice: data.slice } : state));
        }
      },
    );
  }

  function subscribe() {
    mounted = true;
    update({ status: 'idle' });
    // Listen at the cache boundary. React may batch a fast fetch and success into
    // one render, or a cancelled refresh may revert to the old cached data.
    const unsubscribe = client.getQueryCache().subscribe((event) => {
      if (!source || !active() || event.query.queryHash !== hash) return;
      if (event.type === 'removed') {
        fail('REPORT');
        return;
      }
      if (event.type !== 'updated') return;
      const action = event.action;
      if (action.type === 'fetch') {
        retire();
        pending = true;
        update({ status: 'loading' });
      } else if (action.type === 'success' && !action.manual) {
        pending = false;
        compare(client.getQueryData<CashActivity>(queryKey));
      } else if (action.type === 'error') {
        pending = false;
        fail('REPORT');
      }
    });
    return () => {
      mounted = false;
      unsubscribe();
      release();
    };
  }

  function start(file: File, mapping?: Mapping) {
    if (!active()) return;
    release();
    source = { file, mapping };
    pending = true;
    update({ status: 'loading' });
    // Only this user action asks for a report. Wake, refresh and invalidation
    // already fetch one, and the subscription rematches that complete response.
    void refetch();
  }

  function requestPage(page: Page, runId: number) {
    // A click can come from the previous table before React commits a refresh.
    if (!active() || !worker || runId !== generation) return;
    try {
      worker.postMessage({
        type: 'page',
        runId,
        requestId: ++requestId,
        ...page,
      } satisfies WorkerRequest);
    } catch {
      fail('WORKER');
    }
  }

  function cancel() {
    if (!active()) return;
    release();
    update({ status: 'idle' });
  }
  return { subscribe, start, preview, requestPage, cancel };
}

export function useStatementReview({ from, to }: Range, { refetch }: Report) {
  const client = useQueryClient();
  const session = useAuthStore((state) => state.session);
  const [state, update] = useState<ReviewState>({ status: 'idle' });
  const { subscribe, start, preview, requestPage, cancel } = useMemo(
    () => coordinator(client, session, { from, to }, refetch, update),
    [client, session, from, to, refetch],
  );
  useLayoutEffect(subscribe, [subscribe]);
  function pageForCurrentResult(page: Page) {
    if (state.status === 'ready') requestPage(page, state.runId);
  }
  return { state, start, preview, requestPage: pageForCurrentResult, cancel };
}
