import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDate } from '@/lib/format';
import { formatReceivable } from '@/lib/receivableFormat';

interface TableProps {
  name: string;
  source: string;
  children: ReactNode;
}

export function ReviewTable({ name, source, children }: TableProps) {
  const { t } = useTranslation();
  return (
    <table
      aria-label={name}
      className="w-full table-fixed text-left text-sm [overflow-wrap:anywhere] tabular-nums"
    >
      <thead className="text-muted-foreground text-xs max-md:sr-only">
        <tr>
          <th scope="col" className="w-[32%] pr-2 pb-2 font-medium">
            {source}
          </th>
          <th scope="col" className="w-1/4 pr-2 pb-2 font-medium">
            {t('statement.booked')}
          </th>
          <th scope="col" className="pb-2 font-medium">
            {t('statement.result')}
          </th>
        </tr>
      </thead>
      <tbody className="max-md:block">{children}</tbody>
    </table>
  );
}

interface RowProps {
  source: ReactNode;
  date: string;
  amount: string;
  currency: string;
  children: ReactNode;
}

export function ReviewRow({ source, date, amount, currency, children }: RowProps) {
  const { i18n } = useTranslation();
  const negative = amount.startsWith('-');
  return (
    <tr className="border-y align-top max-md:grid max-md:grid-cols-2 max-md:gap-2 max-md:py-3">
      <td className="md:py-3 md:pr-2">{source}</td>
      <td className="max-md:text-right md:py-3 md:pr-2">
        <time className="text-muted-foreground block text-xs" dateTime={date}>
          {formatDate(date, i18n.language)}
        </time>
        <span className="font-medium">
          {negative ? '−' : ''}
          {formatReceivable(negative ? amount.slice(1) : amount, currency, i18n.language)}
        </span>
        <span className="text-muted-foreground block text-xs">{currency}</span>
      </td>
      <td className="max-md:col-span-2 md:py-3">{children}</td>
    </tr>
  );
}
