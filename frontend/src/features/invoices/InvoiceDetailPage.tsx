import { useEffect, useRef, useState } from 'react';
import { isAxiosError, isCancel } from 'axios';
import { draftActionError, type DraftActionError } from './draftAction';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { toastApiError } from '@/lib/toastApiError';
import { toast } from 'sonner';
import { ArrowLeft, ArrowRightLeft, Ban, Banknote, CheckCircle2, Copy, Eye, FileMinus, Pencil, Repeat, Send, Trash2, XCircle } from 'lucide-react';

import {
  useApproveEstimate,
  useCreateCreditNote,
  useIssueCreditNote,
  useCancelInvoice,
  useConvertEstimate,
  useDeclineEstimate,
  useDeleteInvoice,
  useDuplicateInvoice,
  useInvoice,
  useMarkPaid,
  usePayments,
  useReminders,
  useReversals,
} from '@/hooks/useInvoices';
import { useCustomer } from '@/hooks/useCustomers';
import { useEntityAudit } from '@/hooks/useAudit';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/PageHeader';
import { SettlementRows } from './SettlementRows';
import { StatusBadge } from './StatusBadge';
import { InvoicePreviewDialog } from './InvoicePreviewDialog';
import { SendInvoiceDialog } from './SendInvoiceDialog';
import { MakeRecurringDialog } from './MakeRecurringDialog';
import { RecordPaymentDialog } from './RecordPaymentDialog';
import { RefundPaymentDialog } from './RefundPaymentDialog';
import { formatCurrency, formatDate } from '@/lib/format';
import type { Payment } from '@/api/invoices';

export default function InvoiceDetailPage() {
  const { id } = useParams<{ id: string }>();
  // Browser history can replace the invoice while a payment dialog is open.
  return <InvoiceDetail key={id} id={id} />;
}

function cents(value: string) {
  // JSON may contain a number or a decimal string. Receipts and reversals
  // are positive amounts with at most two decimal places.
  const [whole, fraction = ''] = String(value).split('.');
  return BigInt(whole + fraction.padEnd(2, '0'));
}

function InvoiceDetail({ id }: { id?: string }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  // A payment or reversal in another tab may be newer than the cached detail.
  const detail = useInvoice(id, { refetchOnMount: 'always' });
  const [sendOpen, setSendOpen] = useState(false);
  const refresh = useRef<HTMLButtonElement>(null);
  const denied = isAxiosError(detail.error) && [401, 403, 404].includes(detail.error.response?.status ?? 0);
  // Keep a composed message through a failed background read. The dialog
  // is then locked to its original revision until the user closes it.
  const invoice = detail.isFetchedAfterMount && (detail.isSuccess || (sendOpen && !denied))
    ? detail.data : undefined;
  const customer = useCustomer(invoice?.customerId);
  const reminders = useReminders(invoice && invoice.docType !== 'CREDIT_NOTE' ? id : undefined);
  const ledgerId = invoice?.docType === 'INVOICE' ? id : undefined;
  const payments = usePayments(ledgerId);
  const reversals = useReversals(ledgerId);
  const activity = useEntityAudit('Invoice', id);

  const markPaid = useMarkPaid();
  const cancel = useCancelInvoice();
  const del = useDeleteInvoice();
  const duplicate = useDuplicateInvoice();
  const approve = useApproveEstimate();
  const decline = useDeclineEstimate();
  const convert = useConvertEstimate();
  const createCredit = useCreateCreditNote();
  const issueCredit = useIssueCreditNote();
  const [previewOpen, setPreviewOpen] = useState(false);
  const [recurringOpen, setRecurringOpen] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [refundTarget, setRefundTarget] = useState<Payment | null>(null);
  const [actionProblem, setActionProblem] = useState<DraftActionError>();
  const [sendMode, setSendMode] = useState<'send' | 'resend'>('send');

  useEffect(() => {
    if (denied) setSendOpen(false);
    if (actionProblem) refresh.current?.focus();
  }, [actionProblem, denied]);

  async function reload() {
    const fresh = await detail.refetch();
    if (fresh.isSuccess) setActionProblem(undefined);
  }

  if (!detail.isFetchedAfterMount && !detail.isError) {
    return <div className="text-muted-foreground">{t('common.loading')}</div>;
  }
  if (!invoice) {
    return (
      <div role="alert" className="space-y-2">
        <p className="text-destructive">{t('common.loadFailed')}</p>
        <Button variant="outline" disabled={detail.isFetching} onClick={() => void reload()}>
          {t('draftEditor.refresh')}
        </Button>
      </div>
    );
  }

  async function action<T>(promise: Promise<T>, successKey: string, guarded = false) {
    try {
      await promise;
      toast.success(t(successKey));
    } catch (err) {
      if (isCancel(err)) return;
      const issue = guarded ? draftActionError(err) : undefined;
      if (issue) setActionProblem(issue);
      else toastApiError(err, t('auth.errors.default'));
    }
  }

  const target = { id: invoice.id, draftRevision: invoice.draftRevision };
  const blocked = !!actionProblem || del.isPending || issueCredit.isPending;
  const isEstimate = invoice.docType === 'ESTIMATE';
  const isCreditNote = invoice.docType === 'CREDIT_NOTE';
  const base = isEstimate ? '/estimates' : isCreditNote ? '/credit-notes' : '/invoices';
  const isDraft = invoice.status === 'DRAFT';
  const openStatuses = isEstimate ? ['SENT', 'VIEWED'] : ['SENT', 'VIEWED', 'OVERDUE'];
  const canResend = !isCreditNote && openStatuses.includes(invoice.status);
  const canMarkPaid = invoice.docType === 'INVOICE' && canResend;
  const canCollect = canMarkPaid && Number(invoice.amountDue) > 0;
  const canCancel = canResend && Number(invoice.amountPaid) === 0 && Number(invoice.creditedAmount) === 0;
  const canDecide = isEstimate && openStatuses.includes(invoice.status);
  const canConvert = isEstimate && invoice.status === 'APPROVED' && !invoice.convertedInvoiceId;
  const cur = invoice.currency;
  const balance = invoice.amountDue;
  const reversed = new Map<string, bigint>();
  const refunds = reversals.isFetchedAfterMount && reversals.isSuccess ? reversals.data : [];
  for (const r of refunds) {
    reversed.set(r.paymentId, (reversed.get(r.paymentId) ?? 0n) + cents(r.amount));
  }
  function refundable(payment: Payment) {
    if (!reversals.isFetchedAfterMount || !reversals.isSuccess || !payments.isSuccess) return '0.00';
    const left = cents(payment.amount) - (reversed.get(payment.id) ?? 0n);
    if (left <= 0n) return '0.00';
    return `${left / 100n}.${String(left % 100n).padStart(2, '0')}`;
  }

  return (
    <div>
      {actionProblem && (
        <div className="mb-4 space-y-2" role="alert">
          <p>{t(actionProblem)}</p>
          <Button ref={refresh} variant="outline" disabled={detail.isFetching} onClick={() => void reload()}>
            {t('draftEditor.refresh')}
          </Button>
        </div>
      )}
      <PageHeader
        title={`${invoice.invoiceNumber}`}
        description={customer.data?.name ?? '—'}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => navigate(base)}>
              <ArrowLeft className="mr-2 h-4 w-4" />
              {t('common.back')}
            </Button>
            <Button variant="outline" onClick={() => setPreviewOpen(true)}>
              <Eye className="mr-2 h-4 w-4" />
              {t('invoices.actions.preview')}
            </Button>
            {!isCreditNote && <Button
              variant="outline"
              disabled={duplicate.isPending}
              onClick={() =>
                void action(
                  duplicate
                    .mutateAsync(invoice.id)
                    .then((copy) => navigate(`${base}/${copy.id}/edit`)),
                  isEstimate ? 'estimates.duplicated' : 'invoices.duplicated',
                )
              }
            >
              <Copy className="mr-2 h-4 w-4" />
              {t('invoices.actions.duplicate')}
            </Button>}
            {isDraft && (
              <>
                <Button variant="outline" onClick={() => navigate(`${base}/${invoice.id}/edit`)}>
                  <Pencil className="mr-2 h-4 w-4" />
                  {t('common.edit')}
                </Button>
                <Button
                  variant="outline"
                  disabled={blocked}
                  onClick={() =>
                    void (window.confirm(
                      t(isEstimate ? 'estimates.deleteConfirm' : isCreditNote ? 'creditNotes.deleteConfirm' : 'invoices.deleteConfirm', {
                        number: invoice.invoiceNumber,
                      }),
                    ) &&
                      action(
                        del.mutateAsync(target).then(() => navigate(base)),
                        isEstimate ? 'estimates.deleted' : isCreditNote ? 'creditNotes.deleted' : 'invoices.deleted', true,
                      ))
                  }
                >
                  <Trash2 className="mr-2 h-4 w-4 text-destructive" />
                  {t('common.delete')}
                </Button>
                {!isCreditNote && <Button disabled={blocked} onClick={() => { setSendMode('send'); setSendOpen(true); }}>
                  <Send className="mr-2 h-4 w-4" />
                  {t('invoices.actions.send')}
                </Button>}
              </>
            )}
            {isCreditNote && isDraft && invoice.creditedInvoiceId && (
              <Button
                disabled={blocked || Number(invoice.total) <= 0}
                onClick={() => void action(issueCredit.mutateAsync(target), 'creditNotes.issued', true)}
              >
                <CheckCircle2 className="mr-2 h-4 w-4" />
                {t('creditNotes.actions.issue')}
              </Button>
            )}
            {canCollect && (
              <Button
                variant="outline"
                disabled={createCredit.isPending}
                onClick={() =>
                  void action(
                    createCredit
                      .mutateAsync(invoice.id)
                      .then((note) => navigate(`/credit-notes/${note.id}`)),
                    'creditNotes.created',
                  )
                }
              >
                <FileMinus className="mr-2 h-4 w-4" />
                {t('creditNotes.actions.create')}
              </Button>
            )}
            {!isEstimate && !isCreditNote && (
              <Button variant="outline" onClick={() => setRecurringOpen(true)}>
                <Repeat className="mr-2 h-4 w-4" />
                {t('recurring.actions.makeRecurring')}
              </Button>
            )}
            {canDecide && (
              <>
                <Button
                  disabled={approve.isPending}
                  onClick={() => void action(approve.mutateAsync(invoice.id), 'estimates.approved')}
                >
                  <CheckCircle2 className="mr-2 h-4 w-4" />
                  {t('estimates.actions.approve')}
                </Button>
                <Button
                  variant="outline"
                  disabled={decline.isPending}
                  onClick={() => void action(decline.mutateAsync(invoice.id), 'estimates.declined')}
                >
                  <XCircle className="mr-2 h-4 w-4" />
                  {t('estimates.actions.decline')}
                </Button>
              </>
            )}
            {canConvert && (
              <Button
                disabled={convert.isPending}
                onClick={() =>
                  void action(
                    convert
                      .mutateAsync(invoice.id)
                      .then((created) => navigate(`/invoices/${created.id}`)),
                    'estimates.converted',
                  )
                }
              >
                <ArrowRightLeft className="mr-2 h-4 w-4" />
                {t('estimates.actions.convert')}
              </Button>
            )}
            {canCollect && (
              <Button variant="outline" disabled={markPaid.isPending} onClick={() => setPaymentOpen(true)}>
                <Banknote className="mr-2 h-4 w-4" />
                {t('payments.actions.record')}
              </Button>
            )}
            {canMarkPaid && (
              <Button disabled={markPaid.isPending} onClick={() => void action(markPaid.mutateAsync(invoice.id), 'invoices.markedPaid')}>
                <CheckCircle2 className="mr-2 h-4 w-4" />
                {t('invoices.actions.markPaid')}
              </Button>
            )}
            {canResend && (
              <Button
                variant="outline"
                onClick={() => { setSendMode('resend'); setSendOpen(true); }}
              >
                <Send className="mr-2 h-4 w-4" />
                {t('invoices.actions.resend')}
              </Button>
            )}
            {canCancel && (
              <Button
                variant="outline"
                onClick={() => void action(cancel.mutateAsync(invoice.id), 'invoices.cancelled')}
              >
                <Ban className="mr-2 h-4 w-4" />
                {t('invoices.actions.cancel')}
              </Button>
            )}
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="min-w-0 lg:col-span-2">
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle>{t('invoices.section.lineItems')}</CardTitle>
              <StatusBadge status={invoice.status} />
            </div>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="pb-2 font-medium">{t('invoices.fields.description')}</th>
                  <th className="pb-2 text-right font-medium">{t('invoices.fields.qty')}</th>
                  <th className="pb-2 text-right font-medium">{t('invoices.fields.unitPrice')}</th>
                  <th className="pb-2 text-right font-medium">{t('invoices.fields.taxPct')}</th>
                  <th className="pb-2 text-right font-medium">{t('invoices.totals.amount')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {invoice.lineItems.map((li) => (
                  <tr key={li.id ?? li.description}>
                    <td className="py-2">{li.description}</td>
                    <td className="py-2 text-right tabular-nums">{li.quantity}</td>
                    <td className="py-2 text-right tabular-nums">
                      {formatCurrency(li.unitPrice, cur, i18n.language)}
                    </td>
                    <td className="py-2 text-right tabular-nums">{li.taxRate}%</td>
                    <td className="py-2 text-right tabular-nums">
                      {formatCurrency(li.amount ?? '0', cur, i18n.language)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="ml-auto mt-6 max-w-xs space-y-1 text-sm">
              <Row label={t('invoices.totals.subtotal')} value={formatCurrency(invoice.subtotal, cur, i18n.language)} />
              <Row label={t('invoices.totals.tax')} value={formatCurrency(invoice.taxTotal, cur, i18n.language)} />
              <Row
                label={t('invoices.totals.discount')}
                value={formatCurrency(invoice.discountAmount, cur, i18n.language)}
              />
              <div className="my-2 border-t" />
              <Row label={t('invoices.totals.total')} value={formatCurrency(invoice.total, cur, i18n.language)} bold />
              <SettlementRows invoice={invoice} />
            </div>
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>{t('invoices.section.metadata')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <DetailRow label={t('invoices.fields.issueDate')} value={formatDate(invoice.issueDate, i18n.language)} />
              <DetailRow label={t('invoices.fields.dueDate')} value={formatDate(invoice.dueDate, i18n.language)} />
              {invoice.sentAt && (
                <DetailRow label={t('invoices.timeline.sent')} value={formatDate(invoice.sentAt, i18n.language)} />
              )}
              {invoice.viewedAt && (
                <DetailRow label={t('invoices.timeline.viewed')} value={formatDate(invoice.viewedAt, i18n.language)} />
              )}
              {invoice.paidAt && (
                <DetailRow label={t('invoices.timeline.paid')} value={formatDate(invoice.paidAt, i18n.language)} />
              )}
            </CardContent>
          </Card>

          {(invoice.notes || invoice.terms) && (
            <Card>
              <CardHeader>
                <CardTitle>{t('invoices.section.notesAndTerms')}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                {invoice.notes && (
                  <div>
                    <div className="text-xs uppercase text-muted-foreground">{t('invoices.fields.notes')}</div>
                    <p className="whitespace-pre-line">{invoice.notes}</p>
                  </div>
                )}
                {invoice.terms && (
                  <div>
                    <div className="text-xs uppercase text-muted-foreground">{t('invoices.fields.terms')}</div>
                    <p className="whitespace-pre-line">{invoice.terms}</p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {reminders.isFetchedAfterMount && reminders.isSuccess && reminders.data.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>{t('invoices.reminders.title')}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {reminders.data.map((reminder) => (
                  <div key={reminder.id} className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">
                      {t(`invoices.reminders.${reminder.type}`)}
                    </span>
                    <span>{formatDate(reminder.sentAt, i18n.language)}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {(payments.isError || reversals.isError) && (
            <p role="alert" className="text-destructive">{t('common.loadFailed')}</p>
          )}
          {payments.isFetchedAfterMount && payments.isSuccess && payments.data.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>{t('payments.title')}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {payments.data.map((payment) => {
                  return (
                    <div key={payment.id} className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">
                        {t(`payments.method.${payment.method}`)} · {formatDate(payment.paidOn, i18n.language)}
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="tabular-nums">
                          {formatCurrency(payment.amount, cur, i18n.language)}
                        </span>
                        {refundable(payment) !== '0.00' && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-6 px-2 text-xs"
                            onClick={() => setRefundTarget(payment)}
                          >
                            {t('payments.reversal.action')}
                          </Button>
                        )}
                      </span>
                    </div>
                  );
                })}
                {refunds.map((reversal) => (
                  <div key={reversal.id} className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">
                      {t(`payments.reversal.reasons.${reversal.reason}`)} ·{' '}
                      {formatDate(reversal.createdAt, i18n.language)}
                    </span>
                    <span className="tabular-nums text-destructive">
                      −{formatCurrency(reversal.amount, cur, i18n.language)}
                    </span>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {activity.isFetchedAfterMount && activity.isSuccess && activity.data.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>{t('invoices.activity.title')}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {activity.data.map((entry) => (
                  <div key={entry.id} className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">
                      {t(`audit.actions.${entry.action}`)}
                    </span>
                    <span>{formatDate(entry.createdAt, i18n.language)}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <InvoicePreviewDialog
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        invoiceId={invoice.id}
        invoiceNumber={invoice.invoiceNumber}
        initialTemplate={invoice.template}
        docType={invoice.docType}
      />
      <RefundPaymentDialog
        open={refundTarget != null}
        onClose={() => setRefundTarget(null)}
        payment={refundTarget}
        reversible={refundTarget ? refundable(refundTarget) : '0.00'}
      />
      <RecordPaymentDialog
        open={paymentOpen && canCollect}
        onClose={() => setPaymentOpen(false)}
        invoiceId={invoice.id}
        invoiceNumber={invoice.invoiceNumber}
        balance={balance}
      />
      <MakeRecurringDialog
        open={recurringOpen}
        onClose={() => setRecurringOpen(false)}
        invoiceId={invoice.id}
        invoiceNumber={invoice.invoiceNumber}
      />
      <SendInvoiceDialog
        open={sendOpen && !isCreditNote}
        onClose={() => setSendOpen(false)}
        invoiceId={invoice.id}
        invoiceNumber={invoice.invoiceNumber}
        defaultRecipient={customer.data?.email ?? null}
        mode={sendMode}
        editable={isDraft && detail.isSuccess}
        draftRevision={invoice.draftRevision}
        onReview={setActionProblem}
      />
    </div>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={`flex justify-between ${bold ? 'font-semibold' : ''}`}>
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span>{value}</span>
    </div>
  );
}
