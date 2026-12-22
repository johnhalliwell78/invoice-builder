import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { CanceledError } from 'axios';
import { useAuthStore } from '@/store/authStore';

interface Options<T, V> {
  mutationFn: (variables: V) => Promise<T>;
  onSuccess?: (data: T) => unknown;
  onError?: (error: unknown) => void;
}

/** Bind writes to the session that owns the form, including queued or paused writes. */
export function useSessionMutation<T, V = void>({ mutationFn, onSuccess, onError }: Options<T, V>) {
  // App keys the whole form tree by identity. A render before unmount must not
  // let TanStack update the owner of an in-flight mutation via new options.
  const [session] = useState(() => useAuthStore.getState().session);
  function assertCurrent() {
    if (session !== useAuthStore.getState().session) throw new CanceledError('Session changed');
  }

  return useMutation({
    mutationFn: (variables: V) => {
      // TanStack may defer the actual call until after an identity change.
      assertCurrent();
      return mutationFn(variables);
    },
    onSuccess: async (data) => {
      assertCurrent();
      await onSuccess?.(data);
      // Invalidating active queries can itself await network responses.
      assertCurrent();
    },
    onError: (error) => {
      if (session === useAuthStore.getState().session) onError?.(error);
    },
  });
}
