import { useQuery, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, vi } from 'vitest';
import type { CashActivity, CashEvent, Range } from '@/api/cashActivity';
import { useAuthStore } from '@/store/authStore';
import type { User } from '@/types/api';
import type {
  Counts,
  Receipt,
  StatementRow,
  WorkerReply,
  WorkerRequest,
} from './statement/protocol';
import '@/i18n';

export const range = { from: '2026-02-01', to: '2026-02-28' };
export const owner = { id: 'user', tenantId: 'A' } as User;
export const receipt: Receipt = {
  paymentId: '12345678-b012-4321-9fed-cdef12345678',
  invoiceId: '12345678-b012-4321-9fed-cdef12345679',
  invoiceNumber: 'INV-01',
  occurredOn: '2026-02-02',
  amount: '100.00',
  currency: 'EUR',
  hasReversal: false,
};
export const event: CashEvent = {
  ...receipt,
  eventId: receipt.paymentId,
  kind: 'RECEIPT',
  method: 'BANK_TRANSFER',
};
export const snapshot: CashActivity = {
  ...range,
  readAt: '2026-02-28T12:34:56Z',
  events: [event],
  totals: [{ currency: 'EUR', received: '100.00', reversed: '0.00', net: '100.00' }],
};
export const file = new File(['private'], 'statement.csv', { type: 'text/csv' });
export const candidate: StatementRow = {
  transactionId: 'T1',
  record: 2,
  bookedOn: '2026-02-02',
  reference: 'INV-01',
  amount: '100.00',
  currency: 'EUR',
  status: 'CANDIDATE',
  receipt,
  lineCount: 1,
  receiptCount: 1,
};
export const counts: Counts = {
  statement: {
    CANDIDATE: 1,
    AMBIGUOUS: 0,
    DUPLICATE: 0,
    REVIEW_REVERSED: 0,
    UNMATCHED: 0,
    EXCLUDED: 0,
  },
  receipts: { PAIRED: 1, REVIEW: 0, NO_LINE: 0 },
};

// jsdom lacks module workers. Keep handlers callable after termination to model queued deliveries.
export const workers: ControlledWorker[] = [];
class ControlledWorker {
  messages: WorkerRequest[] = [];
  terminated = false;
  onmessage?: (event: MessageEvent<WorkerReply>) => void;
  onerror?: (event: ErrorEvent) => void;
  constructor() {
    workers.push(this);
  }
  postMessage(message: WorkerRequest) {
    this.messages.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  get runId() {
    return this.messages[0].runId;
  }
  send(data: WorkerReply) {
    act(() => this.onmessage?.(new MessageEvent('message', { data })));
  }
  ready(rows = [candidate], totals = counts) {
    this.send({
      type: 'ready',
      runId: this.runId,
      counts: totals,
      slice: { view: 'statement', filter: 'ALL', page: 0, rows },
      parseMs: 1,
      matchMs: 2,
    });
  }
}

beforeEach(() => {
  workers.length = 0;
  vi.stubGlobal('Worker', ControlledWorker);
  useAuthStore.getState().setAuth('first', owner);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useAuthStore.getState().clearAuth();
});

export function reportFixture() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnWindowFocus: false } },
  });
  const fetchReport = vi
    .fn<(signal: AbortSignal) => Promise<CashActivity>>()
    .mockResolvedValue(snapshot);
  function useReport(period: Range = range) {
    return useQuery({
      queryKey: ['reports', 'cash-activity', period.from, period.to],
      queryFn: ({ signal }) => fetchReport(signal),
      initialData: snapshot,
    });
  }
  function wrapper({ children }: PropsWithChildren) {
    return (
      <QueryClientProvider client={client}>
        <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          {children}
        </MemoryRouter>
      </QueryClientProvider>
    );
  }
  return { client, fetchReport, useReport, wrapper };
}
