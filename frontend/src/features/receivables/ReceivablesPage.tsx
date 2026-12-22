import { useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { RefreshCw } from 'lucide-react';
import { buckets, type Receivables, type ReceivablesFilters } from '@/api/receivables';
import { Button } from '@/components/ui/button';
import { CustomerCombobox } from '@/components/CustomerCombobox';
import { PageHeader } from '@/components/PageHeader';
import { useCustomer } from '@/hooks/useCustomers';
import { useReceivables } from '@/hooks/useReceivables';
import { formatDate } from '@/lib/format';
import { formatReceivable, isQueueCurrency } from '@/lib/receivableFormat';
import { cn } from '@/lib/utils';
import { readFilters, writeFilters } from './filters';
import { ReceivablesTable } from './ReceivablesTable';

export default function ReceivablesPage() {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => readFilters(params), [params]);
  const query = useReceivables(filters);
  const { isFetching, isError, refetch, dataUpdatedAt } = query;
  // Do not correct a page or offer a row action from a stale snapshot on Back.
  const snapshot = query.isFetchedAfterMount && !isError ? query.data : undefined;
  const lastPage = snapshot && Math.max(0, Math.ceil(snapshot.totalElements / filters.size) - 1);
  const outOfRange = lastPage !== undefined && filters.page > lastPage;
  const data = outOfRange ? undefined : snapshot;
  const customer = useCustomer(filters.customerId);
  const currency = data?.currency ?? filters.currency;
  const codes = new Set(data?.summaries.map((item) => item.currency).filter(isQueueCurrency));
  const unclassified = data?.summaries.filter((item) => !isQueueCurrency(item.currency));
  if (currency) codes.add(currency);

  useEffect(() => {
    const normalized = writeFilters(outOfRange ? { ...filters, page: lastPage } : filters);
    if (normalized.toString() !== params.toString()) setParams(normalized, { replace: true });
  }, [params, filters, setParams, outOfRange, lastPage]);

  function change(patch: Partial<ReceivablesFilters>) {
    setParams(writeFilters({ ...filters, currency, page: 0, ...patch }));
  }

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title={t('nav.receivables')}
        description={data && `${formatDate(data.businessDate, i18n.language)} UTC`}
        actions={
          <Button variant="outline" disabled={isFetching} onClick={() => void refetch()}>
            <RefreshCw className="size-4" aria-hidden />
            {t('receivables.refresh')}
          </Button>
        }
      />
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div className="grid w-full grid-cols-[auto_minmax(0,1fr)] gap-4 sm:max-w-md">
          <label className="grid gap-1.5 text-sm font-medium">
            {t('invoices.fields.currency')}
            <select
              className="bg-background h-10 rounded-md border px-3"
              value={currency ?? ''}
              onChange={(event) => change({ currency: event.target.value })}
            >
              {[...codes].sort().map((code) => (
                <option key={code}>{code}</option>
              ))}
            </select>
          </label>
          <div className="space-y-1.5">
            <label className="block text-sm font-medium" htmlFor="receivables-customer">
              {t('invoices.fields.customer')}
            </label>
            <CustomerCombobox
              inputId="receivables-customer"
              selectedId={filters.customerId ?? ''}
              selectedName={
                customer.data?.name ??
                (filters.customerId &&
                  (customer.isPending ? t('common.loading') : t('receivables.unknown')))
              }
              onSelect={(value) => change({ customerId: value?.id })}
              placeholder={t('invoices.filters.allCustomers')}
              clearable
            />
          </div>
        </div>
        {data && (
          <p className="text-muted-foreground ml-auto text-right text-xs md:mb-2" role="status">
            {t('receivables.refreshed', {
              time: new Intl.DateTimeFormat(i18n.language, {
                hour: '2-digit',
                minute: '2-digit',
                hourCycle: 'h23',
                timeZone: 'UTC',
              }).format(dataUpdatedAt),
            })}
          </p>
        )}
      </div>
      {isError ? (
        <div role="alert" className="bg-card space-y-3 rounded-lg border p-6">
          <p>{t('common.loadFailed')}</p>
          <Button onClick={() => void refetch()}>{t('common.retry')}</Button>
        </div>
      ) : (
        <>
          {unclassified?.map((item) => (
            <p
              key={item.currency}
              role="alert"
              className="mb-3 rounded-md border px-4 py-3 text-sm [overflow-wrap:anywhere]"
            >
              {t('receivables.legacyBalance', {
                code: item.currency.trim() || '—',
                open: formatReceivable(item.open, '', i18n.language),
                pastDue: formatReceivable(item.pastDue, '', i18n.language),
              })}
            </p>
          ))}
          {data && <Summary data={data} />}
          <AgingFilter
            data={data}
            selected={filters.bucket}
            onSelect={(bucket) => change({ bucket })}
          />
          <ReceivablesTable data={data} filters={filters} onChange={change} />
        </>
      )}
    </div>
  );
}

type Bucket = ReceivablesFilters['bucket'];

function AgingFilter({
  data,
  selected,
  onSelect,
}: {
  data?: Receivables;
  selected: Bucket;
  onSelect: (key: Bucket) => void;
}) {
  const { t, i18n } = useTranslation();
  const total = data?.buckets.reduce((sum, item) => sum + item.count, 0);
  const current = data?.buckets.find((item) => item.key === 'CURRENT')?.count ?? 0;
  const amount = data?.buckets.find((item) => item.key === selected)?.amount;
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <div
        role="group"
        aria-label={t('receivables.daysLate')}
        className="grid w-full grid-cols-12 gap-1 sm:flex sm:w-auto sm:flex-wrap"
      >
        {buckets.map((key) => {
          const count =
            key === 'ALL'
              ? total
              : key === 'PAST_DUE'
                ? (total ?? 0) - current
                : data?.buckets.find((item) => item.key === key)?.count;
          const label = t('receivables.groups.' + key);
          return (
            <div
              key={key}
              className={cn(
                'relative flex min-h-10 items-center justify-center gap-1.5 rounded-md text-sm font-medium focus-within:outline-2 focus-within:outline-offset-1 sm:px-2.5',
                ['ALL', 'CURRENT', 'PAST_DUE'].includes(key) ? 'col-span-4' : 'col-span-3',
                key === selected
                  ? 'bg-primary text-primary-foreground outline-primary'
                  : 'hover:bg-accent',
              )}
            >
              <button
                type="button"
                aria-pressed={key === selected}
                aria-describedby={`count-${key}`}
                className="cursor-pointer outline-none after:absolute after:inset-0"
                onClick={() => onSelect(key)}
              >
                {label}
              </button>
              <span
                id={`count-${key}`}
                className={cn(
                  'text-xs tabular-nums',
                  key === selected ? 'text-secondary' : 'text-muted-foreground',
                )}
              >
                {data && count}
              </span>
            </div>
          );
        })}
      </div>
      {data && amount && selected !== 'CURRENT' && (
        <p
          role="status"
          className="ml-auto text-sm font-semibold [overflow-wrap:anywhere] tabular-nums"
        >
          <span className="text-muted-foreground font-normal">
            {t('receivables.groups.' + selected)}{' '}
          </span>
          {formatReceivable(amount, data.currency, i18n.language)}
        </p>
      )}
    </div>
  );
}

function Summary({ data }: { data: Receivables }) {
  const { t, i18n } = useTranslation();
  const summary = data.summaries.find((item) => item.currency === data.currency);
  const values = {
    open: summary?.open,
    pastDue: summary?.pastDue,
    current: data.buckets.find((item) => item.key === 'CURRENT')?.amount,
  };
  return (
    <dl className="bg-card mb-6 grid divide-y rounded-lg border px-4 sm:grid-cols-3 sm:divide-x sm:divide-y-0 sm:px-0">
      {Object.entries(values).map(([label, amount]) => (
        <div className="flex items-center justify-between gap-3 py-3 sm:block sm:p-5" key={label}>
          <dt className="text-muted-foreground text-sm">{t('receivables.' + label)}</dt>
          <dd
            className={`text-right text-lg font-semibold tracking-tight [overflow-wrap:anywhere] tabular-nums sm:mt-1 sm:text-left sm:text-2xl ${label === 'pastDue' && amount && amount !== '0.00' ? 'text-rose-800' : ''}`}
          >
            {formatReceivable(amount ?? '0.00', data.currency, i18n.language)}
          </dd>
        </div>
      ))}
    </dl>
  );
}
