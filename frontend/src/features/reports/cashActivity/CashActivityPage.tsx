import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isAxiosError } from 'axios';
import { z } from 'zod';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import type { CashActivity, Range } from '@/api/cashActivity';
import { useCashActivity } from '@/hooks/useCashActivity';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { todayIso } from '@/lib/format';
import { formatReceivable } from '@/lib/receivableFormat';
import { StatementReview } from './StatementReview';
import { CashTable } from './CashTable';

function monthToDate() {
  const to = todayIso();
  return { from: to.slice(0, 8) + '01', to };
}

const day = z
  .string()
  .date()
  .min(10)
  .max(10)
  .refine((d) => !d.startsWith('0000'));
function valid({ from, to }: Range) {
  return (
    day.safeParse(from).success &&
    day.safeParse(to).success &&
    from <= to &&
    Date.parse(to) - Date.parse(from) < 31 * 86400000
  );
}

export default function CashActivityPage() {
  const { t } = useTranslation();
  const [range, setRange] = useState(monthToDate);
  const [draft, setDraft] = useState(range);
  const applied = range.from === draft.from && range.to === draft.to;
  const ok = valid(draft);
  return (
    <div className="min-w-0">
      <Link
        className="text-muted-foreground mb-3 inline-flex items-center gap-2 text-sm hover:underline"
        to="/reports"
      >
        <ArrowLeft size={14} aria-hidden />
        {t('reports.title')}
      </Link>
      <PageHeader title={t('cashActivity.title')} description={t('cashActivity.description')} />
      <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
        <form
          className="flex flex-wrap items-end gap-3 max-sm:w-full"
          onSubmit={(e) => {
            e.preventDefault();
            if (ok) setRange(draft);
          }}
        >
          {(['from', 'to'] as const).map((side) => (
            <div key={side} className="min-w-0 space-y-1.5 max-sm:flex-1">
              <Label htmlFor={'activity-' + side}>{t('reports.' + side)}</Label>
              <Input
                type="date"
                required
                id={'activity-' + side}
                value={draft[side]}
                onChange={(e) => setDraft({ ...draft, [side]: e.target.value })}
              />
            </div>
          ))}
          {!applied && (
            <Button disabled={!ok} type="submit">
              {t('cashActivity.apply')}
            </Button>
          )}
        </form>
        {!ok && (
          <p role="alert" className="text-destructive text-sm">
            {t('cashActivity.range')}
          </p>
        )}
        {applied && <Report key={range.from + range.to} range={range} />}
      </div>
    </div>
  );
}

function Totals({ totals }: Pick<CashActivity, 'totals'>) {
  const { t, i18n } = useTranslation();
  return (
    <div className="bg-card divide-y rounded-xl border">
      {totals.map((row) => (
        <div
          key={row.currency}
          className="grid grid-cols-1 items-center gap-2 p-4 md:grid-cols-[5rem_repeat(3,minmax(0,1fr))] md:gap-4 md:p-5"
        >
          <h2 className="bg-muted w-fit rounded-md px-2 py-1 text-sm font-semibold tracking-wide">
            {row.currency}
          </h2>
          {(['received', 'reversed', 'net'] as const).map((key) => {
            const raw = row[key];
            const negative = raw.startsWith('-');
            return (
              <dl
                key={key}
                className="flex min-w-0 items-baseline justify-between gap-3 md:block md:text-right"
              >
                <dt className="text-muted-foreground text-sm">{t('cashActivity.' + key)}</dt>
                <dd
                  className={
                    'text-right text-lg font-semibold tracking-tight [overflow-wrap:anywhere] tabular-nums ' +
                    (negative
                      ? 'text-rose-800 dark:text-rose-300'
                      : key === 'net'
                        ? 'text-emerald-800 dark:text-emerald-300'
                        : '')
                  }
                >
                  {negative ? '-' : ''}
                  {formatReceivable(negative ? raw.slice(1) : raw, row.currency, i18n.language)}
                </dd>
              </dl>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function Report({ range }: { range: Range }) {
  const { t, i18n } = useTranslation();
  const report = useCashActivity(range);
  const { data, error } = report;
  const code = isAxiosError<{ code?: string }>(error) ? error.response?.data?.code : undefined;
  const reason =
    code === 'ACTIVITY_RANGE_TOO_LARGE'
      ? 'tooMany'
      : code === 'ACTIVITY_DATA_INCONSISTENT'
        ? 'inconsistent'
        : 'failed';
  if (!data && !error) return <p role="status">{t('cashActivity.loading')}</p>;
  return (
    <>
      <div className="text-muted-foreground flex grow flex-wrap items-center justify-between gap-2 text-sm sm:justify-end sm:gap-4">
        {error || !data ? (
          <p role="alert">{t('cashActivity.' + reason)}</p>
        ) : (
          <time dateTime={data.readAt}>
            {t('cashActivity.asOf', {
              time: new Date(data.readAt).toLocaleString(i18n.language, { timeZone: 'UTC' }),
            })}
          </time>
        )}
        <Button
          variant="outline"
          disabled={report.isFetching}
          onClick={() => void report.refetch()}
        >
          <RefreshCw size={14} aria-hidden className={report.isFetching ? 'animate-spin' : ''} />
          {t('cashActivity.refresh')}
        </Button>
      </div>
      {data && !error && (
        <div className="w-full min-w-0 space-y-5">
          {data.events.length ? (
            <Totals totals={data.totals} />
          ) : (
            <p role="status" className="rounded-xl border p-6 text-sm">
              {t('cashActivity.empty')}
            </p>
          )}
          <StatementReview range={range} report={report} />
          {data.events.length > 0 && <CashTable events={data.events} />}
        </div>
      )}
    </>
  );
}
