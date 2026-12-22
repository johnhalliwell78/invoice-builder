import { useId, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import '@/i18n/statement';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Range } from '@/api/cashActivity';
import { Button } from '@/components/ui/button';
import { ColumnMapping, type Format } from './ColumnMapping';
import { ReceiptCoverage } from './ReceiptCoverage';
import { ReviewRow, ReviewTable } from './ReviewTable';
import { useAuthStore } from '@/store/authStore';
import {
  fields,
  PAGE_SIZE,
  statementStatuses,
  receiptStatuses,
  type Page,
  type StatementRow,
} from './statement/protocol';
import { useStatementReview, type ReviewState, type Report } from './useStatementReview';

interface Props {
  range: Range;
  report: Report;
}

export function StatementReview(props: Props) {
  const session = useAuthStore((state) => state.session);
  const [epoch, reset] = useState(0);
  useLayoutEffect(() => {
    // Retire even an open picker before this document can enter the back/forward cache.
    const clear = () => flushSync(() => reset((n) => n + 1));
    window.addEventListener('pagehide', clear);
    return () => window.removeEventListener('pagehide', clear);
  }, []);
  const { from, to } = props.range;
  return <ReviewForm key={[session, from, to, epoch].join('/')} {...props} />;
}

function ReviewForm({ range, report }: Props) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState(false);
  const [revision, setRevision] = useState(0);
  const [format, setFormat] = useState<Format>();
  const [cleared, setCleared] = useState(false);
  const { state, start, preview, cancel, requestPage } = useStatementReview(range, report);
  const busy = state.status === 'loading';
  useLayoutEffect(() => {
    const picker = input.current;
    return () => {
      if (picker) picker.value = '';
    };
  }, []);

  function select(present: boolean) {
    cancel();
    setSelected(present);
    setFormat(undefined);
    setRevision((n) => n + 1);
    setCleared(!present);
  }
  function clear() {
    select(false);
    if (input.current) {
      input.current.value = '';
      input.current.focus();
    }
  }

  function compare() {
    const file = input.current?.files?.[0];
    if (file && format !== null) start(file, format);
  }

  return (
    <section aria-labelledby={id} className="bg-card min-w-0 rounded-xl border p-4 text-sm sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={id} className="text-lg font-semibold tracking-tight">
          {t('statement.title')}
        </h2>
        <p className="text-muted-foreground">{t('statement.privacy')}</p>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="flex w-full min-w-0 flex-wrap items-center gap-2 font-medium sm:w-auto sm:flex-1">
          {t('statement.file')}
          <input
            ref={input}
            type="file"
            accept=".csv,text/csv"
            autoComplete="off"
            className="file:bg-muted file:text-foreground h-10 w-full min-w-0 cursor-pointer rounded-md border pr-2 text-sm font-normal file:mr-2 file:h-full file:cursor-pointer file:px-3 file:font-medium sm:w-auto sm:flex-1"
            onChange={(e) => select(!!e.currentTarget.files?.length)}
          />
        </label>
        <ColumnMapping
          key={revision}
          mapped={format !== undefined}
          disabled={!selected || busy}
          onChange={(next) => {
            cancel();
            setFormat(next);
          }}
          onPreview={(delimiter, onHeaders) => {
            const file = input.current?.files?.[0];
            if (file) preview(file, delimiter, onHeaders);
          }}
        />
        <div className="flex items-center gap-2 max-sm:w-full max-sm:[&>button]:flex-1">
          <Button
            type="button"
            disabled={!selected || format === null || busy || report.isFetching}
            onClick={compare}
          >
            {t('statement.compare')}
          </Button>
          <Button type="button" variant="outline" disabled={!selected} onClick={clear}>
            {busy ? t('common.cancel') : t('common.clear')}
          </Button>
        </div>
      </div>
      <div className="text-muted-foreground mt-2 flex flex-wrap justify-between gap-2 text-xs">
        <details className="min-w-0">
          <summary className="cursor-pointer underline underline-offset-2">
            {t('statement.format')}
          </summary>
          <p className="mt-2">{t('statement.requirements')}</p>
          <code className="text-foreground block [overflow-wrap:anywhere]">{fields.join(',')}</code>
        </details>
        <p role="status">
          {busy && t(state.preview ? 'statement.mapping.loading' : 'statement.loading')}
          {cleared && t('statement.cleared')}
          {state.status === 'ready' &&
            t('statement.snapshot', {
              time: new Intl.DateTimeFormat(i18n.language, {
                dateStyle: 'medium',
                timeStyle: 'medium',
                hourCycle: 'h23',
                timeZone: 'UTC',
              }).format(new Date(state.readAt)),
            })}
        </p>
      </div>
      {state.status === 'error' && (
        <p role="alert" className="mt-3 text-rose-800">
          {state.record !== undefined && (
            <strong>{t('statement.record', { record: state.record })}. </strong>
          )}
          {t('statement.errors.' + state.code)}
        </p>
      )}
      {state.status === 'ready' && <Results state={state} requestPage={requestPage} />}
    </section>
  );
}

function Results({
  state,
  requestPage,
}: {
  state: Extract<ReviewState, { status: 'ready' }>;
  requestPage: (page: Page) => void;
}) {
  const { t } = useTranslation();
  const { slice, counts } = state;
  const { page, filter, view } = slice;
  const amounts: Record<string, number> = counts[view];
  const statuses = view === 'statement' ? statementStatuses : receiptStatuses;
  const all = Object.values(amounts).reduce((n, value) => n + value, 0);
  const total = filter === 'ALL' ? all : amounts[filter];
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  function go(next: number, value: string = filter) {
    if (view === 'statement') {
      requestPage({
        view,
        filter: statementStatuses.find((key) => key === value) ?? 'ALL',
        page: next,
      });
    } else {
      requestPage({
        view,
        filter: receiptStatuses.find((key) => key === value) ?? 'ALL',
        page: next,
      });
    }
  }
  return (
    <div className="mt-3 space-y-3 border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex max-w-full flex-wrap gap-1">
          {(['statement', 'receipts'] as const).map((side) => (
            <Button
              key={side}
              type="button"
              size="sm"
              variant={view === side ? 'default' : 'ghost'}
              aria-pressed={view === side}
              className="h-auto min-h-9 whitespace-normal"
              onClick={() => requestPage({ view: side, filter: 'ALL', page: 0 })}
            >
              {t('statement.' + side)}
              <span aria-hidden className="text-xs tabular-nums">
                {Object.values(counts[side]).reduce((n, value) => n + value, 0)}
              </span>
            </Button>
          ))}
        </div>
        <label className="flex max-w-full flex-wrap items-center gap-2">
          {t('statement.filter')}
          <select
            value={filter}
            className="bg-background h-10 max-w-full rounded-md border px-2"
            onChange={(event) => go(0, event.target.value)}
          >
            <option value="ALL">
              {t('statement.status.ALL')} ({all})
            </option>
            {statuses.map((key) => (
              <option value={key} key={key}>
                {t('statement.status.' + key)} ({amounts[key]})
              </option>
            ))}
          </select>
        </label>
      </div>
      <ul
        aria-live="polite"
        className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs"
      >
        {statuses.map(
          (key) =>
            amounts[key] > 0 && (
              <li key={key}>
                {t('statement.status.' + key)}{' '}
                <strong className="text-foreground tabular-nums">{amounts[key]}</strong>
              </li>
            ),
        )}
      </ul>
      {slice.view === 'statement' ? (
        <StatementRows rows={slice.rows} />
      ) : (
        <ReceiptCoverage rows={slice.rows} />
      )}
      {!total && <p className="text-muted-foreground py-2 text-center">{t('statement.empty')}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span aria-live="polite" className="text-muted-foreground mr-2">
          {t('common.pageOf', { current: page + 1, total: pages })}
        </span>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={t('statement.previous')}
          disabled={!page}
          onClick={() => go(page - 1)}
        >
          <ChevronLeft aria-hidden className="size-4" />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={t('statement.next')}
          disabled={page + 1 >= pages}
          onClick={() => go(page + 1)}
        >
          <ChevronRight aria-hidden className="size-4" />
        </Button>
      </div>
    </div>
  );
}

function StatementRows({ rows }: { rows: StatementRow[] }) {
  const { t } = useTranslation();
  return (
    <ReviewTable name={t('statement.statement')} source={t('statement.transaction')}>
      {rows.map((row) => (
        <ReviewRow
          key={row.record}
          date={row.bookedOn}
          amount={row.amount}
          currency={row.currency}
          source={
            <>
              <span className="text-muted-foreground block text-xs">
                {t('statement.record', { record: row.record })}
              </span>
              <bdi className="block font-semibold whitespace-pre-wrap">{row.transactionId}</bdi>
              <bdi className="whitespace-pre-wrap">{row.reference}</bdi>
            </>
          }
        >
          <p
            className={
              row.status === 'CANDIDATE' ? 'font-semibold text-emerald-800' : 'font-semibold'
            }
          >
            {t('statement.status.' + row.status)}
          </p>
          <p className="text-muted-foreground text-xs">
            {t('statement.reason.' + (row.exclusion ?? row.status), {
              lines: row.lineCount,
              receipts: row.receiptCount,
            })}
          </p>
          {row.receipt && (
            <Link
              className="underline underline-offset-2"
              to={'/invoices/' + row.receipt.invoiceId}
            >
              {row.receipt.invoiceNumber}
            </Link>
          )}
        </ReviewRow>
      ))}
    </ReviewTable>
  );
}
