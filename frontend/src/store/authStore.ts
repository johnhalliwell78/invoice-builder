import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import type { User } from '@/types/api';

interface AuthState {
  session: number;
  accessToken: string | null;
  user: User | null;
  isInitialized: boolean;
  setAuth: (token: string, user: User) => void;
  clearAuth: (options?: { loggingOut: boolean }) => void;
  markInitialized: () => void;
}

/**
 * In-memory auth state. The access token is intentionally NOT persisted —
 * page reloads trigger a silent /refresh to recover the session.
 */
export const useAuthStore = create<AuthState>()(
  immer((set) => ({
    session: 0,
    accessToken: null,
    user: null,
    isInitialized: false,

    setAuth: (token, user) =>
      set((state) => {
        if (state.user?.id !== user.id || state.user.tenantId !== user.tenantId) {
          state.session++;
        }
        state.accessToken = token;
        state.user = user;
        state.isInitialized = true;
      }),

    clearAuth: (options) =>
      set((state) => {
        state.session++;
        state.accessToken = null;
        state.user = null;
        // Keep the login form closed until the server finishes clearing the cookie.
        state.isInitialized = !options?.loggingOut;
      }),

    markInitialized: () =>
      set((state) => {
        state.isInitialized = true;
      }),
  })),
);

export const selectIsAuthenticated = (s: AuthState) => s.accessToken !== null && s.user !== null;
