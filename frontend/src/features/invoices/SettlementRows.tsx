import { useTranslation } from 'react-i18next';
import { formatCurrency } from '@/lib/format';
import type { Invoice } from '@/types/api';

type Settlement = Pick<
  Invoice,
  'docType' | 'status' | 'currency' | 'amountPaid' | 'creditedAmount' | 'amountDue' | 'overpayment'
>;

/** The ledger computes each value. Never infer a receivable from the face total. */
export function SettlementRows({
  invoice,
  compact = false,
}: {
  invoice: Settlement;
  compact?: boolean;
}) {
  const { t, i18n } = useTranslation();
  if (
    invoice.docType !== 'INVOICE' ||
    invoice.status === 'DRAFT' ||
    (invoice.status === 'CANCELLED' && Number(invoice.overpayment) === 0)
  ) {
    return null;
  }
  const rows = [
    { label: t('invoices.totals.amountPaid'), amount: invoice.amountPaid },
    { label: t('creditNotes.credited'), amount: invoice.creditedAmount },
    { label: t('payments.balance'), amount: invoice.amountDue, always: true },
    { label: t('payments.overpayment'), amount: invoice.overpayment },
  ];
  return (
    <dl
      className={
        compact ? 'text-muted-foreground mt-1 ml-auto w-fit text-xs font-normal' : 'space-y-1'
      }
    >
      {rows.map(({ label, amount, always }) =>
        always || Number(amount) > 0 ? (
          <div
            key={label}
            className={
              always && !compact
                ? 'bg-muted mt-3 flex flex-wrap justify-between gap-x-3 rounded-md px-3 py-2.5 font-semibold'
                : 'flex flex-wrap justify-between gap-x-3'
            }
          >
            <dt>{label}</dt>
            <dd className="tabular-nums">
              {formatCurrency(amount, invoice.currency, i18n.language)}
            </dd>
          </div>
        ) : null,
      )}
    </dl>
  );
}
