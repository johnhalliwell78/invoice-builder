import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { toast } from 'sonner';
import { expect, it, vi } from 'vitest';
import '@/i18n';
import { useAuthStore } from '@/store/authStore';
import type { User } from '@/types/api';
import { useNotificationSocket } from './useNotificationSocket';

let receive: (frame: { body: string }) => void;
vi.mock('sonner', () => ({ toast: vi.fn() }));
vi.mock('@stomp/stompjs', () => ({
  Client: class {
    private onConnect: () => void;
    constructor(options: { onConnect: () => void }) {
      this.onConnect = options.onConnect;
    }
    activate() {
      this.onConnect();
    }
    subscribe(_: string, callback: typeof receive) {
      receive = callback;
    }
    deactivate() {}
  },
}));

it('ignores a frame from the previous tenant even before the effect cleans up', () => {
  const { setAuth, clearAuth } = useAuthStore.getState();
  const a = { id: 'one', tenantId: 'A' } as User;
  const b = { id: 'two', tenantId: 'B' } as User;
  setAuth('old', a);
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const view = renderHook(useNotificationSocket, {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  const fromA = receive;
  const frame = { body: JSON.stringify({ type: 'INVOICE_PAID', message: 'INV-A-123' }) };
  fromA(frame);
  expect(toast).toHaveBeenCalledOnce();
  act(() => {
    setAuth('new', b);
    fromA(frame);
  });
  fromA(frame);
  view.unmount();
  clearAuth();
  expect(toast).toHaveBeenCalledOnce();
  expect(invalidate).toHaveBeenCalledOnce();
});
