import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PropsWithChildren } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import App from '@/App';
import { useAuthStore } from '@/store/authStore';
import { defaults, emptyQueue, queue } from '@/test/receivables';
import type { User } from '@/types/api';
import { useReceivables } from './useReceivables';
import { useDashboard } from './useDashboard';

vi.mock('@/router', async () => {
  const { createMemoryRouter } = await import('react-router-dom');
  const { default: Page } = await import('@/features/receivables/ReceivablesPage');
  function Authenticated() {
    const signedIn = useAuthStore((state) => !!state.user);
    return signedIn ? <Page /> : <p>Signed out</p>;
  }
  return { router: createMemoryRouter([{ path: '/', element: <Authenticated /> }]) };
});
vi.mock(import('@/api/client'), async (importOriginal) => ({
  ...(await importOriginal()),
  bootstrapAuth: vi.fn(),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  useAuthStore.getState().clearAuth();
});

function provider() {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: 30000, retry: false } },
  });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

it('cancels the old server request and ignores its delayed body after a currency change', async () => {
  let finish!: () => void;
  let signal: AbortSignal | undefined;
  vi.spyOn(api, 'get')
    .mockImplementationOnce(
      (_url, options) =>
        new Promise((resolve) => {
          signal = options?.signal as AbortSignal;
          finish = () => resolve({ data: { data: queue } });
        }),
    )
    .mockResolvedValue({ data: { data: { ...emptyQueue, currency: 'USD' } } });
  const { wrapper } = provider();
  const hook = renderHook((currency: string) => useReceivables({ ...defaults, currency }).data, {
    wrapper,
    initialProps: 'EUR',
  });
  hook.rerender('USD');
  expect(signal?.aborted).toBe(true);
  await waitFor(() => expect(hook.result.current?.currency).toBe('USD'));
  await act(() => Promise.resolve(finish()));
  expect(hook.result.current?.rows).toEqual([]);
});

it('refreshes on return within the cache lifetime and participates in invoice invalidation', async () => {
  vi.spyOn(api, 'get')
    .mockResolvedValueOnce({ data: { data: emptyQueue } })
    .mockResolvedValue({ data: { data: queue } });
  const { wrapper, client } = provider();
  client.setQueryData(['invoices', 'receivables', defaults], queue);
  const hook = renderHook(() => useReceivables(defaults).data, { wrapper });
  await waitFor(() => expect(hook.result.current?.totalElements).toBe(0));
  await act(async () => {
    await client.invalidateQueries({ queryKey: ['invoices'] });
  });
  await waitFor(() => expect(hook.result.current?.totalElements).toBe(2));
});

it('refetches at UTC midnight, recalculates after wake and removes timers on unmount', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-18T23:59:55.000Z'));
  const dates: string[] = [];
  vi.spyOn(api, 'get').mockImplementation(() => {
    const businessDate = new Date().toISOString().slice(0, 10);
    dates.push(businessDate);
    return Promise.resolve({ data: { data: { ...queue, businessDate } } });
  });
  const { wrapper } = provider();
  const hook = renderHook(() => useReceivables(defaults).data, { wrapper });
  async function advance(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }
  await advance(4999);
  expect(dates).toEqual(['2026-12-18']);
  await advance(10);
  expect(hook.result.current?.businessDate).toBe('2026-12-19');
  vi.setSystemTime(new Date('2026-12-21T23:59:58Z'));
  act(() => {
    window.dispatchEvent(new Event('focus'));
  });
  await advance(50);
  expect(hook.result.current?.businessDate).toBe('2026-12-21');
  await advance(2000);
  expect(hook.result.current?.businessDate).toBe('2026-12-22');
  expect(dates).toEqual(['2026-12-18', '2026-12-19', '2026-12-21', '2026-12-22']);
  hook.unmount();
  window.dispatchEvent(new Event('focus'));
  await advance(86400000);
  expect(dates).toHaveLength(4);
});

it.each(['switch', 'logout'])(
  'drops the old selection, data and delayed error on %s',
  async (action) => {
    const user = userEvent.setup();
    const { setAuth, clearAuth } = useAuthStore.getState();
    const a = { id: 'a', tenantId: 'A' } as User;
    const b = { id: 'b', tenantId: 'B' } as User;
    let fail!: () => void;
    let signal: AbortSignal | undefined;
    let snapshots = 0;
    vi.spyOn(api, 'get').mockImplementation(async (url, options) => {
      if (url !== '/api/v1/receivables') return new Promise(() => {});
      if (++snapshots === 1) return { data: { data: queue } };
      if (snapshots === 2)
        return new Promise((_resolve, reject) => {
          signal = options?.signal as AbortSignal;
          fail = () => reject(new Error('A late failure'));
        });
      return { data: { data: { ...emptyQueue, currency: 'USD' } } };
    });
    setAuth('first', a);
    const app = render(<App />);
    const details = await screen.findByRole('button', { name: 'Details for INV-101' });
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await user.click(details);
    expect(screen.getByRole('dialog')).toBeVisible();
    act(() => (action === 'switch' ? setAuth('second', b) : clearAuth()));
    expect(signal?.aborted).toBe(true);
    if (action === 'switch') await screen.findByText('No open invoices match these filters.');
    else expect(screen.getByText('Signed out')).toBeVisible();
    await act(() => Promise.resolve(fail()));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(/INV-101|Acme|€90.00/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    app.unmount();
  },
);

it('retires an in-flight first request when it crosses midnight', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-18T23:59:59Z'));
  let finish!: () => void;
  vi.spyOn(api, 'get')
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ data: { data: queue } });
        }),
    )
    .mockResolvedValue({ data: { data: { ...emptyQueue, businessDate: '2026-12-19' } } });
  const { wrapper } = provider();
  const hook = renderHook(() => useReceivables(defaults).data, { wrapper });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1100);
  });
  await act(() => Promise.resolve(finish()));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(hook.result.current?.businessDate).toBe('2026-12-19');
  hook.unmount();
});

it('retires a same-day pending request once for an adjacent burst of wake events', async () => {
  let finish!: () => void;
  let signal: AbortSignal | undefined;
  const get = vi
    .spyOn(api, 'get')
    .mockImplementationOnce(
      (_url, options) =>
        new Promise((resolve) => {
          signal = options?.signal as AbortSignal;
          finish = () => resolve({ data: { data: queue } });
        }),
    )
    .mockResolvedValue({ data: { data: emptyQueue } });
  const { wrapper } = provider();
  const hook = renderHook(() => useReceivables(defaults).data, { wrapper });
  act(() => {
    window.dispatchEvent(new Event('pageshow'));
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
  });
  await waitFor(() => expect(signal?.aborted).toBe(true));
  await act(() => Promise.resolve(finish()));
  await waitFor(() => expect(hook.result.current?.totalElements).toBe(0));
  expect(get).toHaveBeenCalledTimes(2);
});

it('refreshes dashboard debt at midnight UTC and after waking inside the stale time', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-18T23:59:59Z'));
  const get = vi.spyOn(api, 'get').mockResolvedValue({ data: { data: { tiles: [] } } });
  const { wrapper } = provider();
  const hook = renderHook(() => useDashboard(), { wrapper });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1100);
  });
  expect(get).toHaveBeenCalledTimes(2);
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(50);
  });
  expect(get).toHaveBeenCalledTimes(3);
  hook.unmount();
});

it('does not drop a second focus after a payment committed just after the first refresh', async () => {
  vi.useFakeTimers();
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce({ data: { data: queue } })
    .mockResolvedValueOnce({ data: { data: queue } })
    .mockResolvedValue({ data: { data: emptyQueue } });
  const { wrapper } = provider();
  const hook = renderHook(() => useReceivables(defaults).data, { wrapper });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5);
  });
  for (let i = 0; i < 2; ++i) {
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await vi.advanceTimersByTimeAsync(5);
    });
  }
  expect(get).toHaveBeenCalledTimes(3);
  expect(hook.result.current?.totalElements).toBe(0);
  hook.unmount();
});
