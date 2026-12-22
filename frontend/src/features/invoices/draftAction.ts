import '@/i18n/draftAction';
import { OfflineDraftError } from '@/hooks/useSessionMutation';
import { isAxiosError, isCancel } from 'axios';

export function draftActionError(error: unknown) {
  if (error instanceof OfflineDraftError) return 'draftAction.offline';
  if (isCancel(error)) return;
  const status = isAxiosError(error) ? error.response?.status : undefined;
  if (status === 404 || status === 409) return 'draftAction.reviewAction';
  if (!status || status >= 500 || status === 408) return 'draftAction.unknownAction';
}

export type DraftActionError = ReturnType<typeof draftActionError>;
