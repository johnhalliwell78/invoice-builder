import { useEffect, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  flexRender,
  functionalUpdate,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from '@tanstack/react-table';
import { ArrowDown, ArrowUp, PanelRightOpen, ChevronLeft, ChevronRight } from 'lucide-react';
import type { Receivable, Receivables, ReceivablesFilters } from '@/api/receivables';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/lib/format';
import { formatReceivable } from '@/lib/receivableFormat';
import { cn } from '@/lib/utils';
import { InvoicePanel } from './InvoicePanel';

interface Props {
  data?: Receivables;
  filters: ReceivablesFilters;
  onChange: (change: Partial<ReceivablesFilters>) => void;
}

const smallScreen = window.matchMedia?.(
  '(max-width: 719px), (min-width: 1024px) and (max-width: 1119px)',
);
function subscribe(notify: () => void) {
  smallScreen?.addEventListener('change', notify);
  return () => smallScreen?.removeEventListener('change', notify);
}

const empty: Receivable[] = [];

export function ReceivablesTable({ data, filters, onChange }: Props) {
  const { t, i18n } = useTranslation();
  const [selection, setSelection] = useState<{ id: string; filters: ReceivablesFilters }>();
  const selected =
    selection?.filters === filters ? data?.rows.find((row) => row.id === selection.id) : undefined;
  useEffect(() => {
    if (!selected) setSelection(undefined);
  }, [selected]);
  const compact = useSyncExternalStore(subscribe, () => !!smallScreen?.matches);
  const columns: ColumnDef<Receivable>[] = [
    {
      accessorKey: 'number',
      header: t('invoices.publicTitle'),
      cell: ({ row: { original: item } }) => (
        <>
          <Link
            className="font-semibold underline-offset-4 hover:underline"
            to={`/invoices/${item.id}`}
          >
            {item.number}
          </Link>
          {compact && (
            <span className="text-muted-foreground mt-1 block text-xs">{item.customerName}</span>
          )}
        </>
      ),
    },
    { accessorKey: 'customerName', header: t('invoices.fields.customer') },
    {
      accessorKey: 'dueDate',
      header: compact ? t('receivables.due') : t('invoices.fields.dueDate'),
      cell: ({ row: { original: item } }) => (
        <>
          <time dateTime={item.dueDate}>{formatDate(item.dueDate, i18n.language)}</time>
          {compact && item.daysPastDue > 0 && (
            <span className="mt-1 block text-xs text-rose-800">
              {t('receivables.late', { count: item.daysPastDue })}
            </span>
          )}
        </>
      ),
    },
    {
      accessorKey: 'daysPastDue',
      header: t('receivables.daysLate'),
      cell: ({ row }) => (
        <span className={row.original.daysPastDue ? 'text-rose-800' : 'text-muted-foreground'}>
          {row.original.daysPastDue}
        </span>
      ),
    },
    {
      accessorKey: 'amountDue',
      header: t('receivables.balance'),
      cell: ({ row: { original: item } }) => (
        <span className="font-semibold">
          {formatReceivable(item.amountDue, item.currency, i18n.language)}
        </span>
      ),
    },
  ];
  const sorting = [{ id: 'dueDate', desc: filters.sort === 'NEWEST' }];
  const pagination = { pageIndex: filters.page, pageSize: filters.size };
  const pages = Math.max(1, Math.ceil((data?.totalElements ?? 0) / filters.size));
  const table = useReactTable({
    data: data?.rows ?? empty,
    columns,
    getRowId: (row) => row.id,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    manualSorting: true,
    enableSortingRemoval: false,
    enableMultiSort: false,
    pageCount: Math.min(pages, 10001),
    state: {
      sorting,
      pagination,
      columnVisibility: { customerName: !compact, daysPastDue: !compact },
    },
    onSortingChange: (update) =>
      onChange({
        sort: functionalUpdate(update, sorting)[0]?.desc ? 'NEWEST' : 'OLDEST',
      }),
    onPaginationChange: (update) =>
      onChange({ page: functionalUpdate(update, pagination).pageIndex }),
  });

  function align(id: string) {
    return cn(
      'py-3',
      compact ? 'px-1 first:pl-3 text-[13px]' : 'px-3 first:pl-5',
      compact && id === 'number' && 'w-[37%] max-[360px]:w-[31%]',
      compact && id === 'dueDate' && 'w-[30%]',
      (id === 'amountDue' || id === 'daysPastDue') && 'text-right',
    );
  }

  return (
    <div className="bg-card rounded-lg border">
      <table
        aria-label={t('nav.receivables')}
        className="w-full table-fixed text-left text-sm [overflow-wrap:anywhere] tabular-nums"
      >
        <thead className="text-muted-foreground">
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id}>
              {group.headers.map(({ id, column }) => {
                const label = String(column.columnDef.header);
                const descending = column.getIsSorted() === 'desc';
                const Arrow = descending ? ArrowDown : ArrowUp;
                return (
                  <th
                    key={id}
                    scope="col"
                    className={cn(align(id), 'font-medium')}
                    aria-sort={
                      id === 'dueDate' ? (descending ? 'descending' : 'ascending') : undefined
                    }
                  >
                    {id === 'dueDate' ? (
                      <button
                        type="button"
                        className="text-foreground flex min-h-8 cursor-pointer items-center gap-1 text-left hover:underline"
                        onClick={column.getToggleSortingHandler()}
                      >
                        {label}
                        <Arrow aria-hidden className="size-4 shrink-0" />
                      </button>
                    ) : (
                      label
                    )}
                  </th>
                );
              })}
              <th scope="col" className={cn('text-center font-medium', compact ? 'w-10' : 'w-24')}>
                <span className={compact ? 'sr-only' : ''}>{t('receivables.details')}</span>
              </th>
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((row) => (
            <tr key={row.id} className="hover:bg-muted/40 focus-within:bg-muted/40 border-t">
              {row.getVisibleCells().map((cell) => (
                <td key={cell.id} className={align(cell.column.id)}>
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </td>
              ))}
              <td className="text-center">
                <Button
                  variant="ghost"
                  size={compact ? 'icon' : 'sm'}
                  aria-label={t('receivables.showDetails', { number: row.original.number })}
                  aria-haspopup="dialog"
                  onClick={() => setSelection({ id: row.id, filters })}
                >
                  {compact ? (
                    <PanelRightOpen className="size-4" aria-hidden />
                  ) : (
                    t('receivables.details')
                  )}
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {selected && (
        <InvoicePanel key={selected.id} row={selected} onClose={() => setSelection(undefined)} />
      )}
      {!data ? (
        <p role="status" className="border-t p-6 text-center">
          {t('common.loading')}
        </p>
      ) : (
        !data.rows.length && (
          <p role="status" className="border-t p-6 text-center">
            {t('receivables.empty')}
          </p>
        )
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t p-3 text-sm sm:px-5">
        <label className="text-muted-foreground flex items-center gap-2">
          <span className="sr-only sm:not-sr-only">{t('receivables.perPage')}</span>
          <select
            value={filters.size}
            className="text-foreground h-9 rounded-md border px-2"
            onChange={(event) => onChange({ size: event.target.value === '50' ? 50 : 25 })}
          >
            <option value="25">25</option>
            <option value="50">50</option>
          </select>
        </label>
        <div className="flex items-center gap-2">
          <span role="status" className="text-muted-foreground mr-1">
            {data && t('common.pageOf', { current: filters.page + 1, total: pages })}
          </span>
          <Button
            variant="outline"
            size="icon"
            aria-label={t('common.previous')}
            disabled={!table.getCanPreviousPage()}
            onClick={() => table.previousPage()}
          >
            <ChevronLeft className="size-4" aria-hidden />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label={t('common.next')}
            disabled={!table.getCanNextPage()}
            onClick={() => table.nextPage()}
          >
            <ChevronRight className="size-4" aria-hidden />
          </Button>
        </div>
      </div>
    </div>
  );
}
