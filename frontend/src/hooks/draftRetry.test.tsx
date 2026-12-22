import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import axios, { AxiosError, AxiosHeaders } from 'axios';
import { afterEach, expect, it, vi } from 'vitest';

import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import type { User } from '@/types/api';
import { useDeleteInvoice, useIssueCreditNote, useSendInvoice, useUpdateInvoice } from './useInvoices';
import { OfflineDraftError } from './useSessionMutation';

const adapter = api.defaults.adapter;
const owner = { id: 'owner', tenantId: 'A' } as User;
const target = { id: 'i1', draftRevision: '9007199254740993' };
const payload = {
  customerId: 'c1', currency: 'EUR', issueDate: '2026-12-01', dueDate: '2026-12-31', lineItems: [],
};

afterEach(() => {
  vi.restoreAllMocks();
  api.defaults.adapter = adapter;
  useAuthStore.getState().clearAuth();
  onlineManager.setOnline(true);
});

function useDraftCommands() {
  const update = useUpdateInvoice(target.id, () => true);
  const send = useSendInvoice();
  const remove = useDeleteInvoice();
  const issue = useIssueCreditNote();
  return {
    save: () => update.mutateAsync({ draftRevision: target.draftRevision, payload }),
    send: () => send.mutateAsync({ ...target, payload: { subject: 'Invoice' } }),
    delete: () => remove.mutateAsync(target),
    issue: () => issue.mutateAsync(target),
  };
}

for (const command of ['save', 'send', 'delete', 'issue'] as const) {
  it.each(['unmounted', 'offline', 'reconnected', 'active'] as const)(
    `checks ownership before repeating ${command} after a 401 when %s`,
    async (state) => {
      useAuthStore.getState().setAuth('original', owner);
      const attempts: unknown[] = [];
      api.defaults.adapter = config => {
        attempts.push([config.method, config.url, config.data, config.headers.get('X-Draft-Revision')]);
        // A second attempt, if permitted, still has to handle another writer winning.
        const status = config.headers.Authorization === 'Bearer original' ? 401 : 409;
        return Promise.reject(new AxiosError('rejected', String(status), config, undefined, {
          config, status, statusText: 'rejected', headers: new AxiosHeaders(), data: {},
        }));
      };
      let release!: () => void;
      const refresh = vi.spyOn(axios, 'post').mockImplementation(() => new Promise(resolve => {
        release = () => resolve({ data: { data: { user: owner, accessToken: 'rotated' } } });
      }));
      const client = new QueryClient();
      const { result, unmount } = renderHook(useDraftCommands, {
        wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
      });
      await act(async () => {
        const resultOfWrite = result.current[command]().catch((err: unknown) => err);
        await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
        if (state === 'unmounted') unmount();
        if (state === 'offline' || state === 'reconnected') onlineManager.setOnline(false);
        if (state === 'reconnected') onlineManager.setOnline(true);
        release();
        const error = await resultOfWrite;
        expect(attempts).toHaveLength(state === 'active' ? 2 : 1);
        expect(attempts[0]).toContain(target.draftRevision);
        if (state === 'active') {
          expect(attempts[1]).toEqual(attempts[0]);
          expect(error).toMatchObject({ response: { status: 409 } });
        } else if (state === 'unmounted') {
          expect(axios.isCancel(error)).toBe(true);
        } else {
          expect(error).toBeInstanceOf(OfflineDraftError);
        }
      });
      expect(useAuthStore.getState().accessToken).toBe('rotated');
    },
  );
}
