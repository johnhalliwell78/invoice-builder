import { useCallback, useEffect, useRef } from 'react';
import { useAuthStore } from '@/store/authStore';

/** A previous form or callback must not replace the active session or redirect its owner. */
export function useAuthPageActive() {
  const session = useAuthStore((s) => s.session);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return useCallback(() => mounted.current && session === useAuthStore.getState().session, [session]);
}
