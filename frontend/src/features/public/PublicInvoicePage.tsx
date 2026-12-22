import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { CreditCard } from 'lucide-react';

import { isAxiosError } from 'axios';

import { getPublicInvoice, startPublicCheckout, type PublicInvoiceView } from '@/api/invoices';
import type { ProblemDetail } from '@/types/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { SettlementRows } from '@/features/invoices/SettlementRows';
import { StatusBadge } from '@/features/invoices/StatusBadge';
import { formatCurrency, formatDate } from '@/lib/format';

/** sessionStorage marker: "a Stripe payment for this invoice is in flight". */
function pendingPayment(token: string, pending?: boolean) {
  // Older markers held JSON. Only their presence matters. Some browsers
  // block storage, in which case the success URL must survive a reload.
  try {
    const key = `ib_pay_pending_${token}`;
    if (pending === undefined) return window.sessionStorage.getItem(key) !== null;
    if (pending) window.sessionStorage.setItem(key, '1');
    else window.sessionStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

function hasBalance(invoice: PublicInvoiceView) {
  return invoice.docType === 'INVOICE' &&
    ['SENT', 'VIEWED', 'OVERDUE'].includes(invoice.status) && Number(invoice.amountDue) > 0;
}

export default function PublicInvoicePage() {
  const { token } = useParams<{ token: string }>();
  return <RecipientView key={token} token={token} />;
}

function RecipientView({ token }: { token?: string }) {
  const { t, i18n } = useTranslation();
  const [invoice, setInvoice] = useState<PublicInvoiceView | null>(null);
  const [error, setError] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const paymentResult = searchParams.get('payment');
  const [confirming, setConfirming] = useState(() =>
    paymentResult === 'success' || (!!token && paymentResult !== 'cancelled' && pendingPayment(token)),
  );
  const settled = invoice !== null && !hasBalance(invoice);

  const request = useRef(0);
  const mounted = useRef(false);
  const load = useCallback(
    async () => {
      if (!token) return null;
      const current = ++request.current;
      try {
        const fresh = await getPublicInvoice(token);
        if (!mounted.current || current !== request.current) return null;
        setError(false);
        setInvoice(fresh);
        return fresh;
      } catch {
        if (mounted.current && current === request.current) setError(true);
        return null;
      }
    },
    [token],
  );

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  // Returning from Stripe. The redirect only tells us the shopper came back —
  // the webhook is what actually books the payment, and it usually lands a
  // second or two later. Until the ledger confirms, the invoice still looks
  // unpaid, so we must NOT re-offer the pay button: that is how a shopper
  // ends up charged twice.
  useEffect(() => {
    if (!token || !paymentResult) return;
    if (paymentResult === 'success') {
      toast.success(t('payments.public.thanks'));
      setConfirming(true);
      if (!pendingPayment(token, true)) return;
    } else if (paymentResult === 'cancelled') {
      toast.info(t('payments.public.cancelled'));
      setConfirming(false);
      pendingPayment(token, false);
    }
    const next = new URLSearchParams(searchParams);
    next.delete('payment');
    setSearchParams(next, { replace: true });
    // Runs once per return from Stripe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paymentResult]);

  // Checkout covers the outstanding balance. Another partial receipt can
  // arrive before the checkout webhook and must not re-enable Pay.
  useEffect(() => {
    if (!token || !confirming) return;
    if (settled) {
      pendingPayment(token, false);
      setConfirming(false);
      return;
    }

    let cancelled = false;
    let timer = 0;

    const tick = async (attempt: number) => {
      const fresh = await load();
      if (cancelled || (fresh && !hasBalance(fresh))) return;
      if (attempt >= 8) {
        // Webhook still not visible. Leave Pay suppressed and the marker in
        // place: a stuck webhook must never become a second charge.
        return;
      }
      timer = window.setTimeout(() => void tick(attempt + 1), 2000);
    };
    timer = window.setTimeout(() => void tick(1), 1200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [token, load, confirming, settled]);

  async function pay() {
    if (!token || !invoice || redirecting || confirming) return;
    setRedirecting(true);
    try {
      const url = await startPublicCheckout(token);
      if (!mounted.current) return;
      pendingPayment(token, true);
      window.location.href = url;
    } catch (err) {
      if (!mounted.current) return;
      pendingPayment(token, false);
      setRedirecting(false);
      const detail = isAxiosError<ProblemDetail>(err) ? err.response?.data?.detail : undefined;
      toast.error(detail ?? t('payments.public.failed'));
    }
  }

  if (error) {
    return (
      <PublicShell>
        <div className="rounded-md border border-destructive/50 bg-destructive/5 p-6 text-destructive">
          {t('invoices.publicNotFound')}
        </div>
      </PublicShell>
    );
  }
  if (!invoice) {
    return (
      <PublicShell>
        <div className="text-muted-foreground">{t('common.loading')}</div>
      </PublicShell>
    );
  }

  const cur = invoice.currency;
  const canPay = invoice.paymentEnabled && hasBalance(invoice);
  return (
    <PublicShell>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">
            {t(invoice.docType === 'ESTIMATE' ? 'estimates.publicTitle' : 'invoices.publicTitle')}{' '}
            {invoice.invoiceNumber}
          </h1>
          <p className="text-sm text-muted-foreground">{invoice.issuer.name}</p>
        </div>
        {confirming && (
          <span className="text-sm text-muted-foreground">{t('payments.public.confirming')}</span>
        )}
        {canPay && !confirming && (
          <Button size="lg" disabled={redirecting} onClick={() => void pay()}>
            <CreditCard className="mr-2 h-4 w-4" />
            {redirecting
              ? t('payments.public.redirecting')
              : t('payments.public.pay', {
                  amount: formatCurrency(invoice.amountDue, cur, i18n.language),
                })}
          </Button>
        )}
        <StatusBadge status={invoice.status} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="min-w-0 lg:col-span-2">
          <CardHeader>
            <CardTitle>{t('invoices.section.lineItems')}</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm max-sm:block">
              <thead className="text-left text-xs uppercase text-muted-foreground max-sm:sr-only">
                <tr>
                  <th className="pb-2 font-medium">{t('invoices.fields.description')}</th>
                  <th className="pb-2 text-right font-medium">{t('invoices.fields.qty')}</th>
                  <th className="pb-2 text-right font-medium">{t('invoices.fields.unitPrice')}</th>
                  <th className="pb-2 text-right font-medium">{t('invoices.fields.taxPct')}</th>
                  <th className="pb-2 text-right font-medium">{t('invoices.totals.amount')}</th>
                </tr>
              </thead>
              <tbody className="divide-y max-sm:block">
                {invoice.lineItems.map((li) => (
                  <tr key={li.id} className="max-sm:grid max-sm:grid-cols-3 max-sm:gap-x-3 max-sm:py-2">
                    <td className="col-span-2 py-2 [overflow-wrap:anywhere] max-sm:font-medium">{li.description}</td>
                    <td className="py-2 tabular-nums sm:text-right">
                      <span className="block text-xs text-muted-foreground sm:hidden" aria-hidden="true">{t('invoices.fields.qty')}</span>
                      {li.quantity}
                    </td>
                    <td className="py-2 text-right tabular-nums">
                      <span className="block text-xs text-muted-foreground sm:hidden" aria-hidden="true">{t('invoices.fields.unitPrice')}</span>
                      {formatCurrency(li.unitPrice, cur, i18n.language)}
                    </td>
                    <td className="py-2 text-right tabular-nums">
                      <span className="block text-xs text-muted-foreground sm:hidden" aria-hidden="true">{t('invoices.fields.taxPct')}</span>
                      {li.taxRate}%
                    </td>
                    <td className="col-start-3 row-start-1 py-2 text-right tabular-nums max-sm:font-medium">
                      {formatCurrency(li.amount, cur, i18n.language)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="ml-auto mt-6 max-w-xs space-y-1 text-sm">
              <Row label={t('invoices.totals.subtotal')} value={formatCurrency(invoice.subtotal, cur, i18n.language)} />
              <Row label={t('invoices.totals.tax')} value={formatCurrency(invoice.taxTotal, cur, i18n.language)} />
              {Number(invoice.discountAmount) > 0 && (
                <Row
                  label={t('invoices.totals.discount')}
                  value={formatCurrency(invoice.discountAmount, cur, i18n.language)}
                />
              )}
              <div className="my-2 border-t" />
              <Row
                label={t('invoices.totals.total')}
                value={formatCurrency(invoice.total, cur, i18n.language)}
                bold
              />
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
              <Row label={t('invoices.fields.issueDate')} value={formatDate(invoice.issueDate, i18n.language)} />
              <Row label={t('invoices.fields.dueDate')} value={formatDate(invoice.dueDate, i18n.language)} />
              {invoice.issuer.taxId && (
                <Row label={t('settings.fields.taxId')} value={invoice.issuer.taxId} />
              )}
            </CardContent>
          </Card>

          {(invoice.notes || invoice.terms) && (
            <Card>
              <CardHeader>
                <CardTitle>{t('invoices.section.notesAndTerms')}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                {invoice.notes && <p className="whitespace-pre-line">{invoice.notes}</p>}
                {invoice.terms && (
                  <p className="whitespace-pre-line text-muted-foreground">{invoice.terms}</p>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </PublicShell>
  );
}

function PublicShell({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="min-h-screen bg-muted/30">
      <header className="border-b bg-background">
        <div className="mx-auto max-w-5xl p-4 text-sm font-medium">{t('app.name')}</div>
      </header>
      <main className="mx-auto max-w-5xl p-6">{children}</main>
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
