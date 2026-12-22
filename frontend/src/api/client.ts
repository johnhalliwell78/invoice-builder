import axios, { type AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { useAuthStore } from '@/store/authStore';
import type { ApiEnvelope, AuthResponse, ProblemDetail } from '@/types/api';

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8080';

export class WritePausedError extends Error {
  constructor() { super('Write paused'); }
}

interface RetriableConfig extends InternalAxiosRequestConfig {
  canDispatch?: () => boolean;
  _retry?: boolean;
  _session?: number;
}

export const api = axios.create({
  baseURL: API_URL,
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

/** Serialize updates to the shared, HTTP-only refresh cookie across same-origin tabs. */
export async function withAuthCookie<T>(request: () => Promise<T>): Promise<T> {
  const { session } = useAuthStore.getState();
  const run = async () => {
    if (session !== useAuthStore.getState().session) throw new axios.CanceledError('Session changed');
    return request();
  };
  return navigator.locks ? await navigator.locks.request('invoice-builder-auth-cookie', run) : run();
}

// Capture ownership at dispatch, including when a caller logs out in the same tick.
api.interceptors.request.use(
  (config: RetriableConfig) => {
    const { session, accessToken } = useAuthStore.getState();
    config._session = session;
    if (accessToken && (config._retry || !config.headers.Authorization)) {
      config.headers.Authorization = `Bearer ${accessToken}`;
    }
    return config;
  },
  undefined,
  { synchronous: true },
);

let flight: { session: number; result: Promise<void>; controller: AbortController } | undefined;
useAuthStore.subscribe(({ session }) => {
  if (flight && session !== flight.session) flight.controller.abort();
});

function refreshAccessToken(session: number): Promise<void> {
  if (flight?.session === session) return flight.result;
  const controller = new AbortController();
  const { user } = useAuthStore.getState();
  const result = withAuthCookie(() =>
    axios.post<ApiEnvelope<AuthResponse>>(
      '/api/v1/auth/refresh',
      {},
      {
        baseURL: API_URL,
        withCredentials: true,
        headers: user ? { 'X-Session-User': user.id } : undefined,
        signal: controller.signal,
        timeout: 10_000,
      },
    ),
  )
    .then((res) => {
      const current = useAuthStore.getState();
      const { accessToken, user } = res.data.data;
      // The cookie may belong to another tab's account. Never replay a mutation as that user.
      if (
        session !== current.session ||
        (current.user && (user.id !== current.user.id || user.tenantId !== current.user.tenantId))
      ) {
        throw new axios.CanceledError('Session changed');
      }
      current.setAuth(accessToken, user);
    })
    .finally(() => {
      if (flight?.controller === controller) flight = undefined;
    });
  flight = { session, result, controller };
  return result;
}

api.interceptors.response.use(
  (response) => {
    if ((response.config as RetriableConfig)._session !== useAuthStore.getState().session) {
      throw new axios.CanceledError('Session changed');
    }
    return response;
  },
  async (error: AxiosError<ProblemDetail>) => {
    const original = error.config as RetriableConfig | undefined;
    const { session, user, accessToken } = useAuthStore.getState();
    // A rejected response can contain the old tenant's figures and request body.
    if (original && original._session !== session) throw new axios.CanceledError('Session changed');
    if (
      error.response?.status !== 401 ||
      !user ||
      !original ||
      original._retry ||
      original.url?.includes('/api/v1/auth/')
    ) {
      throw error;
    }
    original._retry = true;
    try {
      // A parallel request may already have rotated the token.
      if (original.headers.Authorization === `Bearer ${accessToken}`) {
        await refreshAccessToken(session);
      }
    } catch {
      const current = useAuthStore.getState();
      if (current.session === session) current.clearAuth();
      throw new axios.CanceledError('Session changed');
    }
    if (useAuthStore.getState().session !== session) throw new axios.CanceledError('Session changed');
    // A 401 did not commit. Permission for a new attempt can disappear
    // while this request waits for a shared refresh or another tab.
    if (original.canDispatch && !original.canDispatch()) throw new WritePausedError();
    return api(original);
  },
);

export async function bootstrapAuth(): Promise<void> {
  const { session } = useAuthStore.getState();
  try {
    await refreshAccessToken(session);
  } catch {
    // No valid refresh cookie — user stays anonymous.
  } finally {
    const current = useAuthStore.getState();
    if (session === current.session) current.markInitialized();
  }
}
