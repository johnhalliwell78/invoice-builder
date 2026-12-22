import { isAxiosError, isCancel } from 'axios';
import { toast } from 'sonner';
import type { ProblemDetail } from '@/types/api';

export function toastApiError(error: unknown, fallback: string) {
  if (isCancel(error)) return;
  const detail = isAxiosError<ProblemDetail>(error) ? error.response?.data?.detail : undefined;
  toast.error(detail ?? fallback);
}
