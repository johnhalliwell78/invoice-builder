import { api, withAuthCookie } from './client';
import type { ApiEnvelope, AuthResponse, User } from '@/types/api';

export interface LoginPayload {
  email: string;
  password: string;
}

export interface RegisterPayload {
  email: string;
  password: string;
  fullName: string;
  tenantName: string;
  defaultCurrency?: string;
  defaultLocale?: string;
}

export async function login(payload: LoginPayload): Promise<AuthResponse> {
  const res = await withAuthCookie(() =>
    api.post<ApiEnvelope<AuthResponse>>('/api/v1/auth/login', payload, { timeout: 15_000 }),
  );
  return res.data.data;
}

export async function register(payload: RegisterPayload): Promise<AuthResponse> {
  const res = await withAuthCookie(() =>
    api.post<ApiEnvelope<AuthResponse>>('/api/v1/auth/register', payload, { timeout: 15_000 }),
  );
  return res.data.data;
}

export async function logout(userId: string): Promise<void> {
  await withAuthCookie(() =>
    api.post('/api/v1/auth/logout', {}, {
      timeout: 10_000,
      headers: { 'X-Session-User': userId },
    }),
  );
}

export async function getCurrentUser(token: string): Promise<User> {
  const res = await api.get<ApiEnvelope<User>>('/api/v1/auth/me', {
    headers: { Authorization: `Bearer ${token}` },
  });
  return res.data.data;
}

export function oauth2AuthorizeUrl(provider: 'google' | 'github'): string {
  const base = import.meta.env.VITE_API_URL ?? 'http://localhost:8080';
  return `${base}/api/v1/auth/oauth2/authorization/${provider}`;
}
