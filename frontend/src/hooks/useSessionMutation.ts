import { useLayoutEffect, useRef, useState } from 'react';
import { onlineManager, useMutation } from '@tanstack/react-query';
import { CanceledError } from 'axios';
import { useAuthStore } from '@/store/authStore';

export class OfflineDraftError extends Error {}

interface Options<T, V> {
  draft?: boolean;
  mutationFn: (variables: V, assertDispatch: () => void) => Promise<T>;
  onSuccess?: (data: T) => unknown;
  onError?: (error: unknown) => void;
}

/** Bind writes to the session that owns the form, including queued or paused writes. */
export function useSessionMutation<T, V = void>({ mutationFn, onSuccess, onError, draft = false }: Options<T, V>) {
  // App keys the whole form tree by identity. A render before unmount must not
  // let TanStack update the owner of an in-flight mutation via new options.
  const [session] = useState(() => useAuthStore.getState().session);
  const active = useRef(true);
  const interruptions = useRef(0);
  useLayoutEffect(() => {
    active.current = true;
    // Even a brief disconnect during refresh ends permission for this write.
    // Reconnecting only permits a new, explicit command.
    const unsubscribe = draft ? onlineManager.subscribe(online => {
      if (!online) interruptions.current++;
    }) : undefined;
    return () => {
      active.current = false;
      unsubscribe?.();
    };
  }, [draft]);

  function assertCurrent(checkRoute = true) {
    if (draft && checkRoute && !active.current) throw new CanceledError('Editor closed');
    if (session !== useAuthStore.getState().session) throw new CanceledError('Session changed');
  }

  return useMutation({
    // Paused mutations survive navigation. A guarded command needs a new
    // explicit decision after reconnecting, even within the same session.
    ...(draft ? { networkMode: 'always' as const, retry: false } : {}),
    mutationFn: (variables: V) => {
      const atDispatch = interruptions.current;
      function assertDispatch() {
        assertCurrent();
        if (draft && (interruptions.current !== atDispatch || !onlineManager.isOnline() || !navigator.onLine)) {
          throw new OfflineDraftError();
        }
      }
      assertDispatch();
      return mutationFn(variables, assertDispatch);
    },
    onSuccess: async (data) => {
      // Invalidate stale lists even if the owning editor has just closed.
      assertCurrent(false);
      await onSuccess?.(data);
      // Invalidating active queries can itself await network responses.
      assertCurrent();
    },
    onError: (error) => {
      if (session === useAuthStore.getState().session) onError?.(error);
    },
  });
}
