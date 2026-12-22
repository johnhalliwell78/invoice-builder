import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { CashEvent } from '@/api/cashActivity';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/lib/format';
import { formatReceivable } from '@/lib/receivableFormat';

const size = 25;

export function CashTable({ events }: { events: CashEvent[] }) {
  const { t, i18n } = useTranslation();
  const [page, setPage] = useState(0);
  const start = Math.min(page, Math.ceil(events.length / size) - 1) * size;
  return (
    <section className="bg-card rounded-xl border">
      <h2 className="border-b px-5 py-4 text-lg font-semibold tracking-tight">
        {t('cashActivity.movements')}
      </h2>
      <table
        aria-label={t('cashActivity.movements')}
        className="w-full table-fixed text-left text-sm"
      >
        <thead className="text-muted-foreground text-xs max-md:sr-only">
          <tr>
            <th className="px-5 py-3" scope="col">
              {t('cashActivity.date')}
            </th>
            <th scope="col">{t('cashActivity.invoice')}</th>
            <th scope="col">{t('cashActivity.type')}</th>
            <th scope="col">{t('payments.fields.method')}</th>
            <th className="w-1/4 px-5 text-right" scope="col">
              {t('cashActivity.amount')}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y max-md:block">
          {events.slice(start, start + size).map((e) => (
            <tr
              key={e.kind + e.eventId}
              className="border-t [overflow-wrap:anywhere] max-md:grid max-md:grid-cols-2 max-md:gap-1 max-md:p-4"
            >
              <td className="text-muted-foreground md:px-5 md:py-4">
                <time dateTime={e.occurredOn}>{formatDate(e.occurredOn, i18n.language)}</time>
              </td>
              <td className="font-medium max-md:row-start-2 md:pr-2">
                <Link className="underline underline-offset-4" to={'/invoices/' + e.invoiceId}>
                  {e.invoiceNumber}
                </Link>
              </td>
              <td className="max-md:col-start-2 max-md:row-start-2 max-md:text-right">
                {t('cashActivity.' + e.kind)}
                {e.kind === 'RECEIPT' && e.hasReversal && (
                  <span className="text-muted-foreground block text-xs">
                    {t('cashActivity.flag')}
                  </span>
                )}
              </td>
              <td className="text-muted-foreground max-md:col-span-2">
                {t('payments.method.' + e.method)}
              </td>
              <td className="text-right font-medium tabular-nums max-md:col-start-2 max-md:row-start-1 md:px-5">
                {e.kind === 'REVERSAL' ? '-' : ''}
                {formatReceivable(e.amount, e.currency, i18n.language)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {events.length > size && (
        <div className="flex items-center justify-end gap-3 border-t p-3">
          <span className="text-sm tabular-nums" aria-live="polite">
            {t('cashActivity.page', {
              start: start + 1,
              end: Math.min(start + size, events.length),
              total: events.length,
            })}
          </span>
          <Button
            variant="outline"
            size="icon"
            disabled={!start}
            aria-label={t('cashActivity.previous')}
            onClick={() => setPage(start / size - 1)}
          >
            <ChevronLeft size={16} />
          </Button>
          <Button
            variant="outline"
            size="icon"
            disabled={start + size >= events.length}
            aria-label={t('cashActivity.next')}
            onClick={() => setPage(start / size + 1)}
          >
            <ChevronRight size={16} />
          </Button>
        </div>
      )}
    </section>
  );
}
