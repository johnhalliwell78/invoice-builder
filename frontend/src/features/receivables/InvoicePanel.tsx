import { useEffect, useMemo, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { Receivable } from '@/api/receivables';
import type { Invoice } from '@/types/api';
import { Modal } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { reminderKey, useInvoice, useReminders } from '@/hooks/useInvoices';
import { useUtcRefresh } from '@/hooks/useUtcRefresh';
import { formatDate } from '@/lib/format';
import { formatReceivable } from '@/lib/receivableFormat';

// Detail still accepts legacy money such as "30" or "30.5". The queue always uses scale two.
function fixed(amount: string) {
  const [whole, fraction = ''] = amount.split('.');
  return `${whole}.${fraction.padEnd(2, '0')}`;
}

const fields = ['total', 'amountPaid', 'creditedAmount', 'amountDue'] as const;

function matches(row: Receivable, invoice: Invoice) {
  return (
    invoice.id === row.id &&
    invoice.docType === 'INVOICE' &&
    ['SENT', 'VIEWED', 'OVERDUE'].includes(invoice.status) &&
    invoice.invoiceNumber === row.number &&
    invoice.currency === row.currency &&
    invoice.dueDate === row.dueDate &&
    fields.every((key) => fixed(invoice[key]) === row[key])
  );
}

export function InvoicePanel({ row, onClose }: { row: Receivable; onClose: () => void }) {
  const { t } = useTranslation();
  // Retain the dialog and its keyboard trigger across refreshes. If the same invoice
  // has changed while open, retire its old reads and request the new ledger.
  const ledger = [row.currency, row.dueDate, ...fields.map((key) => row[key])].join('/');
  return (
    <Modal
      open
      onClose={onClose}
      title={row.number}
      description={row.customerName}
      footer={
        <Link
          className="bg-primary text-primary-foreground rounded-md px-4 py-2 text-sm font-medium hover:underline"
          to={`/invoices/${row.id}`}
        >
          {t('receivables.openInvoice')}
        </Link>
      }
    >
      <InvoiceSnapshot key={ledger} row={row} />
      <ReminderHistory id={row.id} />
    </Modal>
  );
}

function InvoiceSnapshot({ row }: { row: Receivable }) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const detail = useInvoice(row.id, { refetchOnMount: 'always' });
  const invoice = detail.isFetchedAfterMount && !detail.isError ? detail.data : undefined;
  const lastMismatch = useRef<Invoice | undefined>(undefined);

  useEffect(() => {
    if (invoice && !matches(row, invoice) && lastMismatch.current !== invoice) {
      lastMismatch.current = invoice;
      void client.invalidateQueries({ queryKey: ['invoices', 'receivables'] });
    }
  }, [client, invoice, row]);

  const labels = {
    total: t('invoices.totals.total'),
    amountPaid: t('receivables.netCash'),
    creditedAmount: t('creditNotes.credited'),
    amountDue: t('receivables.balance'),
  };

  return (
    <>
      {detail.isError || (invoice && (invoice.id !== row.id || invoice.docType !== 'INVOICE')) ? (
        <div role="alert">
          <p>{t('common.loadFailed')}</p>
          <Button size="sm" variant="outline" onClick={() => void detail.refetch()}>
            {t('common.retry')}
          </Button>
        </div>
      ) : !invoice ? (
        <p role="status">{t('common.loading')}</p>
      ) : (
        <dl className="space-y-2 text-sm">
          {fields.map((key) => (
            <div
              className={`flex flex-wrap justify-between gap-2 ${key === 'amountDue' ? 'border-t pt-3 font-semibold' : ''}`}
              key={key}
            >
              <dt>{labels[key]}</dt>
              <dd className="tabular-nums">
                {formatReceivable(fixed(invoice[key]), invoice.currency, i18n.language)}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}

function ReminderHistory({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
  const key = useMemo(() => reminderKey(id), [id]);
  useUtcRefresh(key);
  const history = useReminders(id);

  return (
    <>
      <h3 className="mt-6 mb-2 font-semibold">{t('invoices.reminders.title')}</h3>
      {history.isError ? (
        <div role="alert" className="space-y-2 text-sm">
          <p>{t('receivables.historyError')}</p>
          <Button size="sm" variant="outline" onClick={() => void history.refetch()}>
            {t('common.retry')}
          </Button>
        </div>
      ) : !history.isFetchedAfterMount || history.isFetching || !history.data ? (
        <p role="status">{t('common.loading')}</p>
      ) : history.data.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t('receivables.noReminders')}</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {history.data.map((reminder) => (
            <li key={reminder.id} className="flex flex-wrap justify-between gap-2">
              <span>{t('invoices.reminders.' + reminder.type)}</span>
              <time dateTime={reminder.sentAt}>{formatDate(reminder.sentAt, i18n.language)}</time>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
