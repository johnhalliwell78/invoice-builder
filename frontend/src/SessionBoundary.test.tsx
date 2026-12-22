import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import axios, { AxiosError, type AxiosResponse } from 'axios';
import { StrictMode, useState, type PropsWithChildren } from 'react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { toast } from 'sonner';
import { afterEach, expect, it, vi } from 'vitest';

import '@/i18n';
import { api } from '@/api/client';
import * as users from '@/api/users';
import InviteAcceptPage from '@/features/auth/InviteAcceptPage';
import { AppShell } from '@/components/layout/AppShell';
import OAuth2CallbackPage from '@/features/auth/OAuth2CallbackPage';
import { RecordPaymentDialog } from '@/features/invoices/RecordPaymentDialog';
import { useCreateCustomer } from '@/hooks/useCustomers';
import { useAuthStore } from '@/store/authStore';
import type { User } from '@/types/api';

vi.mock('@/hooks/useNotificationSocket', () => ({ useNotificationSocket: vi.fn() }));
vi.mock('@/components/NotificationBell', () => ({ NotificationBell: () => null }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const a = { id: 'one', tenantId: 'A' } as User;
const b = { id: 'two', tenantId: 'B' } as User;
const { setAuth, clearAuth } = useAuthStore.getState();
const initial = api.defaults.adapter;

function Wrapper({ children }: PropsWithChildren) {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

function deferRequest() {
  let finish!: (status: number, data?: unknown) => void;
  api.defaults.adapter = (config) =>
    new Promise<AxiosResponse>((resolve, reject) => {
      finish = (status, data) => {
        const res = { config, status, statusText: '', headers: {}, data };
        if (status >= 400) reject(new AxiosError('failed', undefined, config, undefined, res));
        else resolve(res);
      };
    });
  return async () => {
    await waitFor(() => expect(finish).toBeDefined());
    return (status: number, data?: unknown) =>
      act(() => {
        finish(status, data);
        return Promise.resolve();
      });
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  api.defaults.adapter = initial;
  history.replaceState(null, '', '/');
  clearAuth();
});

it('keeps a late payment error from A out of B’s toast notifications', async () => {
  setAuth('old', a);
  const sent = deferRequest();
  const view = render(
    <RecordPaymentDialog open onClose={vi.fn()} invoiceId="1" invoiceNumber="INV-1" balance="800" />,
    { wrapper: Wrapper },
  );
  fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));
  const finish = await sent();
  view.unmount();
  setAuth('new', b);
  await finish(400, { detail: 'Payment of 800 exceeds the remaining balance of 700' });
  expect(toast.error).not.toHaveBeenCalled();
});

it('does not clear B on completion of A’s OAuth callback', async () => {
  const sent = deferRequest();
  history.replaceState(null, '', '/auth/oauth2/callback#access_token=old');
  const view = render(<OAuth2CallbackPage />, { wrapper: Wrapper });
  const finish = await sent();
  view.unmount();
  setAuth('new', b);
  await finish(200, { data: a });
  expect(useAuthStore.getState()).toMatchObject({ accessToken: 'new', user: b });
  expect(toast.error).not.toHaveBeenCalled();
});

it('does not clear B on completion of A’s logout after session expiry', async () => {
  setAuth('old', a);
  const sent = deferRequest();
  const view = render(<AppShell />, { wrapper: Wrapper });
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  const finish = await sent();
  view.unmount();
  clearAuth();
  setAuth('new', b);
  await finish(204);
  expect(useAuthStore.getState()).toMatchObject({ accessToken: 'new', user: b });
});

it.each(['before', 'after'])(
  'cannot send a customer queued by A under B if the session changes %s unmount',
  async (when) => {
    setAuth('old', a);
    const tokens: unknown[] = [];
    api.defaults.adapter = (config) => {
      tokens.push(config.headers.Authorization);
      return Promise.resolve({ config, status: 200, statusText: '', headers: {}, data: { data: {} } });
    };
    const view = renderHook(useCreateCustomer, { wrapper: Wrapper });
    const pending = view.result.current.mutateAsync({ name: 'A private customer' });
    if (when === 'after') view.unmount();
    act(() => setAuth('new', b));
    if (when === 'before') view.unmount();
    await expect(pending).rejects.toMatchObject({ code: 'ERR_CANCELED' });
    expect(tokens).toHaveLength(0);
  },
);

it('retires a pending payment retry as soon as logout begins', async () => {
  setAuth('old', a);
  let finishRefresh!: () => void;
  vi.spyOn(axios, 'post').mockImplementation(
    () =>
      new Promise((resolve) => {
        finishRefresh = () => resolve({ data: { data: { user: a, accessToken: 'rotated' } } });
      }),
  );
  let payments = 0;
  api.defaults.adapter = (config) => {
    if (config.url === '/payment') {
      payments++;
      if (payments === 1) {
        return Promise.reject(new AxiosError('expired', '401', config, undefined, {
          config,
          status: 401,
          statusText: 'Unauthorized',
          headers: {},
          data: {},
        }));
      }
    }
    return Promise.resolve({ config, status: 200, statusText: 'OK', headers: {}, data: {} });
  };
  const view = render(<AppShell />, { wrapper: Wrapper });
  const pending = api.post('/payment').catch((error: unknown) => error);
  await waitFor(() => expect(finishRefresh).toBeDefined());
  const sent = deferRequest();
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  const finish = await sent();
  api.defaults.adapter = (config) => {
    if (config.url === '/payment') payments++;
    return Promise.resolve({ config, status: 200, statusText: 'OK', headers: {}, data: {} });
  };
  finishRefresh();
  expect(axios.isCancel(await pending)).toBe(true);
  await finish(204);
  view.unmount();
  expect(payments).toBe(1);
  expect(useAuthStore.getState()).toMatchObject({ user: null, isInitialized: true });
});

it('keeps a callback token private to /me until the profile is known', async () => {
  setAuth('old', a);
  history.replaceState(null, '', '/auth/oauth2/callback#access_token=candidate');
  const sent = deferRequest();
  const view = render(<OAuth2CallbackPage />, { wrapper: Wrapper });
  const finish = await sent();
  const current = useAuthStore.getState();
  view.unmount();
  await finish(200, { data: b });
  expect(current).toMatchObject({ accessToken: 'old', user: a });
  expect(useAuthStore.getState()).toMatchObject({ accessToken: 'old', user: a });
});

it('sends the retiring owner when signing out and warns if revocation failed', async () => {
  setAuth('old', a);
  let owner: unknown;
  api.defaults.adapter = (config) => {
    owner = config.headers['X-Session-User'];
    return Promise.reject(new AxiosError('Offline', 'ERR_NETWORK', config));
  };
  const view = render(<AppShell />, { wrapper: Wrapper });
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
  view.unmount();
  expect(owner).toBe(a.id);
  expect(useAuthStore.getState()).toMatchObject({ user: null, isInitialized: true });
});

it('uses the callback token only on /me and completes once in Strict Mode', async () => {
  history.replaceState(null, '', '/auth/oauth2/callback#access_token=candidate');
  const sent: unknown[] = [];
  api.defaults.adapter = (config) => {
    sent.push([config.url, config.headers.Authorization]);
    return Promise.resolve({ config, status: 200, statusText: '', headers: {}, data: { data: a } });
  };
  const view = render(<StrictMode><OAuth2CallbackPage /></StrictMode>, { wrapper: Wrapper });
  await waitFor(() => expect(useAuthStore.getState().user).toEqual(a));
  view.unmount();
  expect(useAuthStore.getState().accessToken).toBe('candidate');
  expect(sent).toEqual([['/api/v1/auth/me', 'Bearer candidate']]);
  expect(window.location.hash).toBe('');
  expect(toast.error).not.toHaveBeenCalled();
});

it('rejects a previous session’s result if the identity changes during cache invalidation', async () => {
  setAuth('old', a);
  const client = new QueryClient();
  let refreshed!: () => void;
  vi.spyOn(client, 'invalidateQueries').mockImplementation(
    () => new Promise<void>((resolve) => { refreshed = resolve; }),
  );
  api.defaults.adapter = (config) => Promise.resolve({
    config, status: 200, statusText: '', headers: {}, data: { data: { id: 'private' } },
  });
  const view = renderHook(useCreateCustomer, {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  const pending = view.result.current.mutateAsync({ name: 'A private customer' });
  await waitFor(() => expect(refreshed).toBeDefined());
  view.unmount();
  setAuth('new', b);
  refreshed();
  await expect(pending).rejects.toMatchObject({ code: 'ERR_CANCELED' });
});

it('keeps a payment error visible for the same user after token renewal', async () => {
  setAuth('old', a);
  const sent = deferRequest();
  const view = render(
    <RecordPaymentDialog open onClose={vi.fn()} invoiceId="1" invoiceNumber="INV-1" balance="800" />,
    { wrapper: Wrapper },
  );
  fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));
  const finish = await sent();
  act(() => setAuth('rotated', a));
  const detail = 'Payment of 800 exceeds the remaining balance of 700';
  await finish(400, { detail });
  expect(toast.error).toHaveBeenCalledWith(detail);
  view.unmount();
});

function renderInvitations() {
  return render(
    <MemoryRouter initialEntries={['/invite/first']}>
      <Link to="/invite/second">Next invitation</Link>
      <Routes>
        <Route path="/invite/:token" element={<InviteAcceptPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

it('retires the original recipient’s form when the invitation changes', async () => {
  vi.spyOn(users, 'getInviteInfo')
    .mockResolvedValueOnce({ tenantName: 'First Tenant', email: 'first@example.test' })
    .mockResolvedValueOnce({ tenantName: 'Second Tenant', email: 'second@example.test' });
  const view = renderInvitations();
  await screen.findByText(/First Tenant/);
  fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'First Recipient' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'TestOnly123' } });
  fireEvent.click(screen.getByText('Next invitation'));
  await screen.findByText(/Second Tenant/);
  expect(screen.getByLabelText('Password')).toHaveValue('');
  expect(screen.getByLabelText('Full name')).toHaveValue('');
  view.unmount();
});

it('ignores a late invitation lookup after moving to the next recipient', async () => {
  let expire!: () => void;
  vi.spyOn(users, 'getInviteInfo')
    .mockImplementationOnce(() => new Promise((_, reject) => {
      expire = () => reject(new Error('Expired first invitation'));
    }))
    .mockResolvedValueOnce({ tenantName: 'Second Tenant', email: 'second@example.test' });
  const view = renderInvitations();
  fireEvent.click(screen.getByText('Next invitation'));
  await screen.findByText(/Second Tenant/);
  await act(() => Promise.resolve(expire()));
  expect(screen.queryByText(/Second Tenant/)).toBeInTheDocument();
  view.unmount();
});
