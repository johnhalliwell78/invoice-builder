import { revision } from '@/lib/draftRevision';
import axios from 'axios';
import { z } from 'zod';
import { api, WritePausedError } from './client';
import type { ApiEnvelope, DocType, Invoice, InvoiceListItem, InvoiceStatus, PageResponse, PreviewTotals, PublicSettlement, Settlement } from '@/types/api';

// Only the legacy fields allow JSON numbers. Bound them before rendering or converting to cents.
const decimal = z.string().regex(/^(0|[1-9][0-9]{0,12})(\.[0-9]{1,2})?$/);
const signedDecimal = z.string().regex(/^-?(0|[1-9][0-9]{0,12})(\.[0-9]{1,2})?$/);
const totals = z.object({
  subtotal: signedDecimal, taxTotal: signedDecimal, discountAmount: decimal, total: decimal,
});
const legacy = z.union([z.number(), z.string()]).transform(String);
const money = legacy.pipe(decimal);
const signedMoney = legacy.pipe(signedDecimal);
const line = z.object({
  quantity: legacy.pipe(z.string().regex(/^[0-9]{1,7}(\.[0-9]{1,3})?$/)),
  unitPrice: signedMoney,
  amount: signedMoney,
  taxRate: money.nullish().transform((value) => value ?? '0'),
  discountPercent: money.nullish().transform((value) => value ?? '0'),
}).passthrough();
const settlement = z.object({
  amountDue: decimal, creditedAmount: decimal, overpayment: decimal,
  total: money, amountPaid: money,
  // List items omit the line breakdown.
  subtotal: signedMoney.optional(), taxTotal: signedMoney.optional(),
  discountAmount: money.optional(), lineItems: z.array(line).optional(),
});

function checked<T extends Settlement>(data: T): T {
  return { ...data, ...settlement.parse(data) };
}

// Legacy public views may omit optional values. A private draft is used for
// full replacements, so require an explicit value (including a real null).
const draftInputs = z.object({
  notes: z.string().nullable(),
  terms: z.string().nullable(),
  lineItems: z.array(z.object({
    taxRate: money.nullable(), discountPercent: money.nullable(),
  })).min(1),
});

function checkedDetail(data: Invoice): Invoice {
  revision.parse(data.draftRevision);
  if (data.status === 'DRAFT') draftInputs.parse(data);
  return checked(data);
}

function draftConfig(expected: string, beforeRetry?: () => void) {
  return { timeout: 30_000, headers: { 'X-Draft-Revision': revision.parse(expected) }, beforeRetry };
}

function checkedReceipt<T extends Payment | Reversal>(entry: T): T {
  return { ...entry, amount: money.parse(entry.amount) };
}

export async function previewTotals(
  payload: Pick<InvoicePayload, 'lineItems' | 'discountAmount'>,
  signal: AbortSignal,
): Promise<PreviewTotals> {
  const res = await api.post<ApiEnvelope<unknown>>('/api/v1/invoices/preview-totals', payload, { signal, timeout: 15_000 });
  return totals.parse(res.data.data);
}

export interface SendInvoicePayload {
  recipientEmail?: string;
  cc?: string[];
  bcc?: string[];
  subject?: string;
  message?: string;
  skipEmail?: boolean;
}

export interface EmailPreview {
  draftRevision: string;
  recipientEmail: string | null;
  subject: string;
  body: string;
}

export interface PublicInvoiceView extends PublicSettlement {
  issuer: { name: string; address: Address | null; taxId: string | null };
  recipient: { name: string; address: Address | null };
  invoiceNumber: string;
  docType: DocType;
  status: InvoiceStatus;
  currency: string;
  subtotal: string;
  taxTotal: string;
  discountAmount: string;
  total: string;
  amountPaid: string;
  issueDate: string;
  dueDate: string;
  notes: string | null;
  terms: string | null;
  paymentEnabled: boolean;
  lineItems: Array<{
    id: string;
    description: string;
    quantity: string;
    unitPrice: string;
    taxRate: string;
    discountPercent: string;
    amount: string;
    sortOrder: number;
  }>;
}

interface Address {
  street?: string;
  city?: string;
  state?: string;
  zip?: string;
  country?: string;
}

export interface InvoicePayload {
  customerId: string;
  currency?: string;
  issueDate: string;
  dueDate: string;
  discountAmount?: string;
  notes?: string;
  terms?: string;
  template?: string;
  docType?: DocType;
  lineItems: Array<{
    description: string;
    quantity: string;
    unitPrice: string;
    taxRate?: string;
    discountPercent?: string;
  }>;
}

export interface InvoiceListParams {
  docType?: DocType;
  status?: InvoiceStatus;
  customerId?: string;
  from?: string;
  to?: string;
  page?: number;
  size?: number;
  sort?: string;
}

export async function listInvoices(params: InvoiceListParams): Promise<PageResponse<InvoiceListItem>> {
  const res = await api.get<ApiEnvelope<PageResponse<InvoiceListItem>>>('/api/v1/invoices', { params });
  const page = res.data.data;
  return { ...page, content: page.content.map(checked) };
}

export async function getInvoice(id: string, signal?: AbortSignal): Promise<Invoice> {
  const res = await api.get<ApiEnvelope<Invoice>>(`/api/v1/invoices/${id}`, { signal, timeout: 15_000 });
  return checkedDetail(res.data.data);
}

export async function createInvoice(payload: InvoicePayload): Promise<Invoice> {
  const res = await api.post<ApiEnvelope<Invoice>>('/api/v1/invoices', payload);
  return checkedDetail(res.data.data);
}

export async function updateInvoice(
  id: string, draftRevision: string, payload: InvoicePayload, canDispatch?: () => boolean,
): Promise<Invoice> {
  const check = canDispatch && (() => {
    if (!canDispatch()) throw new WritePausedError();
  });
  check?.();
  const res = await api.put<ApiEnvelope<Invoice>>(`/api/v1/invoices/${id}`, payload, draftConfig(draftRevision, check));
  return checkedDetail(res.data.data);
}

export async function deleteInvoice(id: string, draftRevision: string, beforeRetry?: () => void): Promise<void> {
  await api.delete(`/api/v1/invoices/${id}`, draftConfig(draftRevision, beforeRetry));
}

export async function duplicateInvoice(id: string): Promise<Invoice> {
  const res = await api.post<ApiEnvelope<Invoice>>(`/api/v1/invoices/${id}/duplicate`);
  return checkedDetail(res.data.data);
}

export async function sendInvoice(
  id: string, draftRevision: string, payload?: SendInvoicePayload, beforeRetry?: () => void,
): Promise<Invoice> {
  const res = await api.post<ApiEnvelope<Invoice>>(
    `/api/v1/invoices/${id}/send`, payload ?? {}, draftConfig(draftRevision, beforeRetry),
  );
  return checkedDetail(res.data.data);
}

export async function getEmailPreview(id: string, signal?: AbortSignal): Promise<EmailPreview> {
  const res = await api.get<ApiEnvelope<EmailPreview>>(`/api/v1/invoices/${id}/email-preview`, { signal, timeout: 15_000 });
  revision.parse(res.data.data.draftRevision);
  return res.data.data;
}

export async function resendInvoice(id: string, payload?: SendInvoicePayload): Promise<Invoice> {
  const res = await api.post<ApiEnvelope<Invoice>>(`/api/v1/invoices/${id}/resend`, payload ?? {});
  return checkedDetail(res.data.data);
}

export interface Reminder {
  id: string;
  recipient: string | null;
  type: 'AUTO_OVERDUE' | 'MANUAL_RESEND';
  sentAt: string;
}

export async function listReminders(id: string, signal?: AbortSignal): Promise<Reminder[]> {
  const res = await api.get<ApiEnvelope<Reminder[]>>(`/api/v1/invoices/${id}/reminders`, { signal });
  return res.data.data;
}

/** Fetches the rendered PDF as a Blob, optionally with a transient template override. */
export async function fetchInvoicePdf(
  id: string,
  mode: 'preview' | 'pdf' = 'preview',
  template?: string,
): Promise<Blob> {
  const res = await api.get(`/api/v1/invoices/${id}/${mode}`, {
    responseType: 'blob',
    params: template ? { template } : undefined,
  });
  return res.data as Blob;
}

/**
 * Anonymous fetch — bypasses the authenticated `api` instance so we don't
 * accidentally attach a stale Bearer token (recipients are not logged in).
 */
export async function getPublicInvoice(token: string): Promise<PublicInvoiceView> {
  const base = import.meta.env.VITE_API_URL ?? 'http://localhost:8080';
  const res = await axios.get<ApiEnvelope<PublicInvoiceView>>(
    `${base}/api/v1/public/invoices/${token}`,
  );
  return checked(res.data.data);
}

export async function createCreditNote(id: string): Promise<Invoice> {
  const res = await api.post<ApiEnvelope<Invoice>>(`/api/v1/invoices/${id}/credit-note`);
  return checkedDetail(res.data.data);
}

export async function issueCreditNote(id: string, draftRevision: string, beforeRetry?: () => void): Promise<Invoice> {
  const res = await api.post<ApiEnvelope<Invoice>>(
    `/api/v1/invoices/${id}/issue-credit-note`, undefined, draftConfig(draftRevision, beforeRetry),
  );
  return checkedDetail(res.data.data);
}

export async function approveInvoice(id: string): Promise<Invoice> {
  const res = await api.post<ApiEnvelope<Invoice>>(`/api/v1/invoices/${id}/approve`);
  return checkedDetail(res.data.data);
}

export async function declineInvoice(id: string): Promise<Invoice> {
  const res = await api.post<ApiEnvelope<Invoice>>(`/api/v1/invoices/${id}/decline`);
  return checkedDetail(res.data.data);
}

export async function convertEstimate(id: string): Promise<Invoice> {
  const res = await api.post<ApiEnvelope<Invoice>>(`/api/v1/invoices/${id}/convert`);
  return checkedDetail(res.data.data);
}

export type PaymentMethod = 'BANK_TRANSFER' | 'CARD' | 'CASH' | 'PAYPAL' | 'OTHER';

export interface Payment {
  id: string;
  amount: string;
  method: PaymentMethod;
  paidOn: string;
  note: string | null;
  createdAt: string;
}

export interface PaymentPayload {
  amount: string;
  method: PaymentMethod;
  paidOn?: string;
  note?: string;
}

export async function recordPayment(id: string, payload: PaymentPayload): Promise<Payment> {
  const res = await api.post<ApiEnvelope<Payment>>(`/api/v1/invoices/${id}/payments`, payload);
  return checkedReceipt(res.data.data);
}

export type ReversalReason = 'REFUND' | 'DISPUTE' | 'ADJUSTMENT';

export interface Reversal {
  id: string;
  paymentId: string;
  amount: string;
  reason: ReversalReason;
  note: string | null;
  createdAt: string;
}

export interface ReversalPayload {
  amount: string;
  reason: ReversalReason;
  note?: string;
}

export async function listReversals(id: string, signal?: AbortSignal): Promise<Reversal[]> {
  const res = await api.get<ApiEnvelope<Reversal[]>>(`/api/v1/invoices/${id}/reversals`, { signal });
  return res.data.data.map(checkedReceipt);
}

export async function reversePayment(paymentId: string, payload: ReversalPayload): Promise<Reversal> {
  const res = await api.post<ApiEnvelope<Reversal>>(
    `/api/v1/invoices/payments/${paymentId}/reverse`,
    payload,
  );
  return checkedReceipt(res.data.data);
}

export async function listPayments(id: string, signal?: AbortSignal): Promise<Payment[]> {
  const res = await api.get<ApiEnvelope<Payment[]>>(`/api/v1/invoices/${id}/payments`, { signal });
  return res.data.data.map(checkedReceipt);
}

/**
 * Starts a Stripe Checkout session for a recipient. Anonymous like
 * {@link getPublicInvoice} — the recipient is not logged in.
 */
export async function startPublicCheckout(token: string): Promise<string> {
  const base = import.meta.env.VITE_API_URL ?? 'http://localhost:8080';
  const res = await axios.post<ApiEnvelope<{ url: string }>>(
    `${base}/api/v1/public/invoices/${token}/checkout`,
  );
  return res.data.data.url;
}

export async function markPaid(id: string): Promise<Invoice> {
  const res = await api.post<ApiEnvelope<Invoice>>(`/api/v1/invoices/${id}/mark-paid`);
  return checkedDetail(res.data.data);
}

export async function cancelInvoice(id: string): Promise<Invoice> {
  const res = await api.post<ApiEnvelope<Invoice>>(`/api/v1/invoices/${id}/cancel`);
  return checkedDetail(res.data.data);
}
