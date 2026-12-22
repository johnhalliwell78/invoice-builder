import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { CoverageRow } from './statement/protocol';
import { ReviewRow, ReviewTable } from './ReviewTable';

export function ReceiptCoverage({ rows }: { rows: CoverageRow[] }) {
  const { t } = useTranslation();
  return (
    <ReviewTable name={t('statement.receipts')} source={t('statement.payment')}>
      {rows.map((row) => (
        <ReviewRow
          key={row.paymentId}
          date={row.occurredOn}
          amount={row.amount}
          currency={row.currency}
          source={
            <>
              <Link
                className="font-semibold underline underline-offset-2"
                to={'/invoices/' + row.invoiceId}
              >
                {row.invoiceNumber}
              </Link>
              <span className="text-muted-foreground mt-1 block text-xs">{row.paymentId}</span>
            </>
          }
        >
          <p
            className={row.status === 'PAIRED' ? 'font-semibold text-emerald-800' : 'font-semibold'}
          >
            {t('statement.status.' + row.status)}
          </p>
          <p className="text-muted-foreground text-xs">
            {row.status === 'PAIRED'
              ? t('statement.record', { record: row.record })
              : t('statement.reason.' + row.status, { count: row.lineCount })}
          </p>
          {row.hasReversal && (
            <p className="mt-1 text-xs font-medium text-amber-900">{t('cashActivity.flag')}</p>
          )}
        </ReviewRow>
      ))}
    </ReviewTable>
  );
}
