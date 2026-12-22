import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSessionMutation } from '@/hooks/useSessionMutation';
import {
  approveInvoice,
  cancelInvoice,
  convertEstimate,
  createCreditNote,
  declineInvoice,
  createInvoice,
  deleteInvoice,
  duplicateInvoice,
  getEmailPreview,
  issueCreditNote,
  getInvoice,
  listInvoices,
  listPayments,
  listReminders,
  listReversals,
  markPaid,
  recordPayment,
  resendInvoice,
  reversePayment,
  sendInvoice,
  updateInvoice,
  type InvoiceListParams,
  type InvoicePayload,
  type PaymentPayload,
  type ReversalPayload,
  type SendInvoicePayload,
} from '@/api/invoices';

const KEY = ['invoices'] as const;

// One mutation can affect both a credit note and its source invoice, plus
// related receipts, reversals, audit entries, dashboard and tax summaries.
function invalidateDocuments(qc: ReturnType<typeof useQueryClient>) {
  return Promise.all(
    [KEY, ['audit', 'Invoice'], ['dashboard'], ['reports']].map((queryKey) =>
      qc.invalidateQueries({ queryKey }),
    ),
  );
}

export function useInvoiceList(params: InvoiceListParams) {
  return useQuery({
    queryKey: [...KEY, 'list', params],
    queryFn: () => listInvoices(params),
    placeholderData: keepPreviousData,
  });
}

export function useInvoice(id: string | undefined, options?: { refetchOnMount: 'always'; retry?: false }) {
  return useQuery({
    queryKey: [...KEY, 'detail', id],
    queryFn: ({ signal }) => getInvoice(id as string, signal),
    enabled: !!id,
    ...options,
  });
}

export function useCreateInvoice() {
  const qc = useQueryClient();
  return useSessionMutation({
    mutationFn: (payload: InvoicePayload) => createInvoice(payload),
    onSuccess: () => invalidateDocuments(qc),
  });
}

export function useUpdateInvoice(id: string, canDispatch: () => boolean) {
  const qc = useQueryClient();
  return useSessionMutation({
    draft: true,
    mutationFn: ({ draftRevision, payload }: { draftRevision: string; payload: InvoicePayload }, assertDispatch) =>
      updateInvoice(id, draftRevision, payload, () => {
        assertDispatch();
        return canDispatch();
      }),
    // An acknowledged write stays acknowledged if a subsequent GET fails.
    onSuccess: () => { void invalidateDocuments(qc); },
  });
}

export function useDuplicateInvoice() {
  const qc = useQueryClient();
  return useSessionMutation({
    mutationFn: (id: string) => duplicateInvoice(id),
    onSuccess: () => invalidateDocuments(qc),
  });
}

type DraftTarget = { id: string; draftRevision: string };

export function useDeleteInvoice() {
  const qc = useQueryClient();
  return useSessionMutation({
    draft: true,
    mutationFn: ({ id, draftRevision }: DraftTarget, assertDispatch) => deleteInvoice(id, draftRevision, assertDispatch),
    onSuccess: () => { void invalidateDocuments(qc); },
  });
}

export function useSendInvoice() {
  const qc = useQueryClient();
  return useSessionMutation({
    draft: true,
    mutationFn: (args: DraftTarget & { payload?: SendInvoicePayload }, assertDispatch) =>
      sendInvoice(args.id, args.draftRevision, args.payload, assertDispatch),
    onSuccess: doc => {
      // The action committed. Stop offering the old draft immediately,
      // even if one of the subsequent reads stalls or fails.
      qc.setQueryData([...KEY, 'detail', doc.id], doc);
      void invalidateDocuments(qc);
    },
  });
}

export function useEmailPreview(id: string, draftRevision: string) {
  return useQuery({
    queryKey: [...KEY, 'email-preview', id, draftRevision],
    queryFn: ({ signal }) => getEmailPreview(id, signal),
    refetchOnMount: 'always',
    retry: false,
  });
}

export function reminderKey(id: string | undefined) {
  return [...KEY, 'reminders', id] as const;
}

export function useReminders(id: string | undefined) {
  return useQuery({
    queryKey: reminderKey(id),
    queryFn: ({ signal }) => listReminders(id as string, signal),
    enabled: !!id,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
  });
}

export function useResendInvoice() {
  const qc = useQueryClient();
  return useSessionMutation({
    mutationFn: (args: { id: string; payload?: SendInvoicePayload }) =>
      resendInvoice(args.id, args.payload),
    onSuccess: () => invalidateDocuments(qc),
  });
}

export function useApproveEstimate() {
  const qc = useQueryClient();
  return useSessionMutation({
    mutationFn: (id: string) => approveInvoice(id),
    onSuccess: () => invalidateDocuments(qc),
  });
}

export function useDeclineEstimate() {
  const qc = useQueryClient();
  return useSessionMutation({
    mutationFn: (id: string) => declineInvoice(id),
    onSuccess: () => invalidateDocuments(qc),
  });
}

export function useConvertEstimate() {
  const qc = useQueryClient();
  return useSessionMutation({
    mutationFn: (id: string) => convertEstimate(id),
    onSuccess: () => invalidateDocuments(qc),
  });
}

// These reads become enabled once fresh invoice detail arrives. Refetch-on-mount
// alone cannot replace data cached before a payment in another tab.
export function usePayments(id: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'payments', id],
    queryFn: ({ signal }) => listPayments(id as string, signal),
    enabled: !!id,
    staleTime: 0,
    refetchOnMount: 'always',
  });
}

export function useRecordPayment(id: string) {
  const qc = useQueryClient();
  return useSessionMutation({
    mutationFn: (payload: PaymentPayload) => recordPayment(id, payload),
    onSuccess: () => invalidateDocuments(qc),
  });
}

export function useReversals(id: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'reversals', id],
    queryFn: ({ signal }) => listReversals(id as string, signal),
    enabled: !!id,
    staleTime: 0,
    refetchOnMount: 'always',
  });
}

export function useReversePayment() {
  const qc = useQueryClient();
  return useSessionMutation({
    mutationFn: (args: { paymentId: string; payload: ReversalPayload }) =>
      reversePayment(args.paymentId, args.payload),
    onSuccess: () => invalidateDocuments(qc),
  });
}

export function useCreateCreditNote() {
  const qc = useQueryClient();
  return useSessionMutation({
    mutationFn: (id: string) => createCreditNote(id),
    onSuccess: () => invalidateDocuments(qc),
  });
}

export function useIssueCreditNote() {
  const qc = useQueryClient();
  return useSessionMutation({
    draft: true,
    mutationFn: ({ id, draftRevision }: DraftTarget, assertDispatch) => issueCreditNote(id, draftRevision, assertDispatch),
    onSuccess: doc => {
      // The action committed. Stop offering the old draft immediately,
      // even if one of the subsequent reads stalls or fails.
      qc.setQueryData([...KEY, 'detail', doc.id], doc);
      void invalidateDocuments(qc);
    },
  });
}

export function useMarkPaid() {
  const qc = useQueryClient();
  return useSessionMutation({
    mutationFn: (id: string) => markPaid(id),
    onSuccess: () => invalidateDocuments(qc),
  });
}

export function useCancelInvoice() {
  const qc = useQueryClient();
  return useSessionMutation({
    mutationFn: (id: string) => cancelInvoice(id),
    onSuccess: () => invalidateDocuments(qc),
  });
}
