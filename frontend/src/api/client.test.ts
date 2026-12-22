import axios, { AxiosError, AxiosHeaders, type AxiosResponse } from 'axios';
import { afterEach, expect, it, vi } from 'vitest';
import { useAuthStore } from '@/store/authStore';
import type { User } from '@/types/api';
import { api, bootstrapAuth } from './client';
import { login } from './auth';

const a = { id: 'one', tenantId: 'A' } as User;
const b = { id: 'two', tenantId: 'B' } as User;
const { setAuth, clearAuth } = useAuthStore.getState();
const initial = api.defaults.adapter;
const response = (user: User) => ({ data: { data: { user, accessToken: 'rotated' } } });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  api.defaults.adapter = initial;
  clearAuth();
});

function expire(attempts?: unknown[]) {
  api.defaults.adapter = (config) => {
    attempts?.push([config.data, config.headers.get('X-Draft-Revision')]);
    if (config.headers.Authorization === 'Bearer rotated') {
      return Promise.resolve({
        config,
        data: 'ok',
        headers: new AxiosHeaders(),
        status: 200,
        statusText: 'OK',
      });
    }
    return Promise.reject(
      new AxiosError('expired', '401', config, undefined, {
        config,
        status: 401,
        statusText: 'Unauthorized',
        headers: new AxiosHeaders(),
        data: {},
      }),
    );
  };
}

it('coalesces simultaneous 401s in one identity', async () => {
  setAuth('old', a);
  expire();
  const refresh = vi.spyOn(axios, 'post').mockResolvedValue(response(a));
  await expect(Promise.all([api.get('/a'), api.get('/b')])).resolves.toHaveLength(2);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it.each(['success', 'failure'])(
  'ignores a late refresh %s after account change',
  async (outcome) => {
    setAuth('old', a);
    expire();
    let finish!: () => void;
    const refresh = vi.spyOn(axios, 'post').mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          finish = () =>
            outcome === 'success' ? resolve(response(a)) : reject(new Error('expired'));
        }),
    );
    const request = api.post('/payment').catch(() => 'rejected');
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    clearAuth();
    setAuth('new', b);
    finish();
    expect(await request).toBe('rejected');
    expect(useAuthStore.getState()).toMatchObject({ accessToken: 'new', user: b });
  },
);

it('never retries a pending mutation under a different cookie owner', async () => {
  setAuth('old', a);
  expire();
  vi.spyOn(axios, 'post').mockResolvedValue(response(b));
  await expect(api.post('/payment')).rejects.toThrow();
  expect(useAuthStore.getState().user).toBeNull();
});

it('discards a response that arrived after the session ended', async () => {
  setAuth('old', a);
  let finish!: () => void;
  api.defaults.adapter = (config) =>
    new Promise<AxiosResponse>((resolve) => {
      finish = () =>
        resolve({ config, status: 200, statusText: 'OK', headers: {}, data: 'private' });
    });
  const request = api.get('/customers').catch(() => 'rejected');
  await vi.waitFor(() => expect(finish).toBeDefined());
  clearAuth();
  setAuth('new', b);
  finish();
  expect(await request).toBe('rejected');
});

it('does not start refresh for an old 401 after a different account signs in', async () => {
  setAuth('old', a);
  const refresh = vi.spyOn(axios, 'post').mockResolvedValue(response(b));
  let finish!: () => void;
  api.defaults.adapter = (config) =>
    new Promise<AxiosResponse>((_, reject) => {
      finish = () =>
        reject(
          new AxiosError('expired', '401', config, undefined, {
            config,
            status: 401,
            statusText: 'Unauthorized',
            headers: new AxiosHeaders(),
            data: {},
          }),
        );
    });
  const request = api.post('/payment').catch(() => 'rejected');
  await vi.waitFor(() => expect(finish).toBeDefined());
  clearAuth();
  setAuth('new', b);
  finish();
  expect(await request).toBe('rejected');
  expect(refresh).not.toHaveBeenCalled();
  expect(useAuthStore.getState()).toMatchObject({ accessToken: 'new', user: b });
});

it('binds refresh to the current user and leaves bootstrap unbound', async () => {
  setAuth('old', a);
  expire();
  const refresh = vi.spyOn(axios, 'post').mockResolvedValue(response(a));
  await api.get('/a');
  expect(refresh.mock.calls[0][2]?.headers).toMatchObject({ 'X-Session-User': a.id });
  clearAuth();
  await bootstrapAuth();
  expect(refresh.mock.calls[1][2]?.headers?.['X-Session-User']).toBeUndefined();
  expect(useAuthStore.getState().user).toEqual(a);
});

it('does not execute a cookie write queued behind another tab when the session changes', async () => {
  let release!: () => void;
  const request = vi.fn((_: string, run: () => Promise<void>) =>
    new Promise<void>((resolve, reject) => {
      release = () => { void run().then(resolve, reject); };
    }),
  );
  vi.stubGlobal('navigator', { locks: { request } });
  const adapter = vi.fn(() => Promise.reject(new Error('Unexpected dispatch')));
  api.defaults.adapter = adapter;
  const pending = login({ email: 'a@example.test', password: 'secret' });
  expect(request).toHaveBeenCalledOnce();
  setAuth('new', b);
  release();
  await expect(pending).rejects.toMatchObject({ code: 'ERR_CANCELED' });
  expect(adapter).not.toHaveBeenCalled();
});

it('preserves the exact draft and precondition across one same-session refresh', async () => {
  setAuth('old', a);
  const attempts: unknown[] = [];
  expire(attempts);
  vi.spyOn(axios, 'post').mockResolvedValue(response(a));
  const payload = { notes: 'text', discountAmount: '99.99' };
  const revision = '9007199254740995';
  await api.put('/invoices/example', payload, { headers: { 'X-Draft-Revision': revision } });
  const expected = [JSON.stringify(payload), revision];
  expect(attempts).toEqual([expected, expected]);
});

it('rechecks permission to dispatch after refresh without interrupting other calls', async () => {
  setAuth('old', a);
  const { updateInvoice } = await import('./invoices');
  const attempts: unknown[] = [];
  expire(attempts);
  let allowed = true;
  const values = { customerId: 'customer', currency: 'EUR', issueDate: '2026-12-01', dueDate: '2026-12-31', lineItems: [] };
  vi.spyOn(axios, 'post').mockImplementation(() => {
    allowed = false;
    return Promise.resolve(response(a));
  });
  await expect(updateInvoice('i1', '0', values, () => allowed)).rejects.toThrow('Write paused');
  expect(attempts).toHaveLength(1);
  await expect(updateInvoice('i1', '0', values, () => allowed)).rejects.toThrow('Write paused');
  expect(attempts).toHaveLength(1);
  await expect(api.get('/other')).resolves.toHaveProperty('data', 'ok');
  expect(useAuthStore.getState().user).toEqual(a);
});
