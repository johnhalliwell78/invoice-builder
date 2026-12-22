import { act, render, screen } from '@testing-library/react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';

import App from './App';
import { useAuthStore } from './store/authStore';
import type { User } from './types/api';

let observed: QueryClient;
vi.mock('./api/client', () => ({ bootstrapAuth: vi.fn() }));
vi.mock('./router', async () => {
  const { createMemoryRouter } = await import('react-router-dom');
  function Probe() {
    observed = useQueryClient();
    return <div>{observed.getQueryData<string>(['customers']) ?? 'empty'}</div>;
  }
  return { router: createMemoryRouter([{ path: '/', element: <Probe /> }]) };
});

it('retires all old queries on logout or tenant switch, while preserving a token refresh', () => {
  const a = { id: 'user', tenantId: 'A' } as User;
  const { setAuth, clearAuth } = useAuthStore.getState();
  setAuth('token', a);
  render(<App />);
  const original = observed;
  original.setQueryData(['customers'], 'private');
  act(() => setAuth('renewed', a));
  expect(observed).toBe(original);
  act(() => setAuth('other', { ...a, tenantId: 'B' }));
  expect(observed).not.toBe(original);
  expect(original.getQueryCache().getAll()).toHaveLength(0);
  original.setQueryData(['customers'], 'late');
  expect(observed.getQueryData(['customers'])).toBeUndefined();
  expect(screen.getByText('empty')).toBeVisible();
  const other = observed;
  act(clearAuth);
  expect(observed).not.toBe(other);
});
