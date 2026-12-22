import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import '@/i18n/draftReview';
import { Modal } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { useCustomer } from '@/hooks/useCustomers';
import { formatCurrency } from '@/lib/format';
import { cn } from '@/lib/utils';
import { compare, equivalent, resolve, selected, units, type Choices, type Unit } from './compare';
import { amounts, fromInvoice, type FormValues } from './values';
import { useDraftPreview } from './useDraftPreview';
import type { Review } from './useDraftEditor';

interface Props {
  review: Review;
  stale: boolean;
  onBack: () => void;
  onApply: (values: FormValues) => void;
}

function Financial({ values, total }: { values: FormValues; total: string | undefined }) {
  const { t, i18n } = useTranslation();
  const customer = useCustomer(values.customerId);
  return (
    <div className="space-y-2">
      <p className="font-semibold tabular-nums">
        {total && formatCurrency(total, values.currency, i18n.language)} {values.currency}
      </p>
      <p>
        {customer.data?.name}
        <span className="block text-xs text-muted-foreground">{t('draftReview.customerId')} {values.customerId}</span>
      </p>
      <dl>
        <dt className="text-muted-foreground">{t('invoices.fields.issueDate')}</dt>
        <dd>{values.issueDate}</dd>
        <dt className="text-muted-foreground">{t('invoices.fields.dueDate')}</dt>
        <dd>{values.dueDate}</dd>
        <dt className="text-muted-foreground">{t('invoices.fields.discountAmount')}</dt>
        <dd>{values.discountAmount || '0'}</dd>
      </dl>
      <ol className="divide-y border-t">
        {values.lineItems.map((line, index) => (
          <li key={index} className="py-2">
            <p className="font-medium">{index + 1}. {line.description}</p>
            <p>{t('invoices.fields.qty')} {line.quantity} × {line.unitPrice}</p>
            <p>{t('invoices.fields.taxPct')} {line.taxRate || '0'} · {t('invoices.fields.discPct')} {line.discountPercent || '0'}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Value({ unit, values, total }: { unit: Unit; values: FormValues; total?: string }) {
  const { t } = useTranslation();
  if (unit === 'financial') return <Financial values={values} total={total} />;
  if (unit === 'template') return <p>{t(`invoices.template.${values.template}`)}</p>;
  return <p className="whitespace-pre-wrap">{values[unit] || t('draftReview.empty')}</p>;
}

const versions = ['original', 'mine', 'latest'] as const;

export default function DraftConflictReview({ review, stale, onApply, onBack }: Props) {
  const { t, i18n } = useTranslation();
  const { base, latest, mine } = review;
  const [attempt, setAttempt] = useState(0);
  const [choices, setChoices] = useState<Choices>({});
  const values = useMemo(() => ({ original: fromInvoice(base), mine, latest: fromInvoice(latest) }),
    [base, latest, mine]);
  const diff = useMemo(() => compare(values.original, mine, values.latest), [values, mine]);
  const result = useMemo(() => resolve(diff, mine, values.latest, choices), [diff, mine, values, choices]);
  const sameAsLatest = !!result && equivalent(result, values.latest);

  // A fresh request is associated with each choice set. Even an older response
  // with the same total cannot authorize a different selection.
  const localRequest = useMemo(() => stale ? null : amounts(mine), [mine, stale]);
  const request = useMemo(() => result && !stale ? amounts(result) : null,
    [result, stale]);
  const local = useDraftPreview(localRequest, 0, attempt);
  const preview = useDraftPreview(request, 0, attempt);
  const totals = { original: base.total, mine: local?.total, latest: latest.total };
  const failed = preview === null || local === null;
  const allowed = !stale && !!local && !!preview && !!result;

  return (
    <Modal open size="xl" title={t('draftReview.title')} description={t('draftReview.description')}
      onClose={onBack} footer={
        <>
          <Button variant="outline" onClick={onBack}>{t('common.back')}</Button>
          <Button disabled={!allowed} onClick={() => { if (allowed) onApply(result); }}>
            {t(sameAsLatest ? 'draftReview.accept' : 'draftReview.apply')}
          </Button>
        </>
      }
    >
      <div className="space-y-5 text-sm">
        {stale && <p role="alert" className="font-medium text-destructive">{t('draftReview.stale')}</p>}
        {units.map(unit => {
          const pick = selected(diff, choices, unit);
          const shared = diff[unit] === 'same';
          return (
            <fieldset key={unit} className="min-w-0 space-y-2" disabled={stale}>
              <legend className="text-base font-semibold">
                {t(unit === 'financial' ? 'draftReview.financial' : `invoices.fields.${unit}`)}
              </legend>
              {unit === 'financial' && (
                <p>
                  {t('draftReview.financialHint')}{' '}
                  {base.docType === 'CREDIT_NOTE' && t('draftReview.credit')}
                </p>
              )}
              {shared && <p className="text-muted-foreground">{t('draftReview.same')}</p>}
              {!pick && <p className="font-medium">{t('draftReview.choose')}</p>}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                {versions.map(side => (
                  <div key={side} className={cn(
                    'min-w-0 space-y-2 rounded-lg border p-3 [overflow-wrap:anywhere]',
                    !shared && pick === side && 'border-primary bg-primary/5',
                  )}>
                    <div className="flex flex-wrap items-baseline justify-between gap-1">
                      {side === 'original' || shared ? (
                        <span className="font-semibold">{t(`draftReview.${side}`)}</span>
                      ) : (
                        <label className="inline-flex cursor-pointer items-center gap-2 font-semibold">
                          <input type="radio" name={unit} checked={pick === side}
                            onChange={() => setChoices(previous => ({ ...previous, [unit]: side }))} />
                          {t(`draftReview.${side}`)}
                        </label>
                      )}
                      {diff[unit] === side && <span className="text-xs">{t('draftReview.suggested')}</span>}
                    </div>
                    {unit === 'financial' && side !== 'mine' && (
                      <p className="text-xs text-muted-foreground">
                        {t('draftReview.version', { revision: side === 'original' ? base.draftRevision : latest.draftRevision })}
                      </p>
                    )}
                    {unit === 'financial' && side === 'mine' && !local && !stale && (
                      <p>{t(local === null ? 'invoices.previewFailed' : 'common.loading')}</p>
                    )}
                    <Value unit={unit} values={values[side]} total={totals[side]} />
                  </div>
                ))}
              </div>
            </fieldset>
          );
        })}
        <div className="rounded-lg bg-muted/50 p-4">
          <h3 className="mb-2 font-semibold">{t('draftReview.result')}</h3>
          <div role="status" aria-label={t('draftReview.result')} className="tabular-nums">
            {stale ? t('draftReview.stale') : !result ? t('draftReview.unresolved')
              : preview === null ? t('draftReview.failed') : !preview ? t('common.loading') : (
                <>
                  <p className="text-lg font-semibold">
                    {formatCurrency(preview.total, result.currency, i18n.language)} {result.currency}
                  </p>
                  <p>{t('invoices.totals.subtotal')} {preview.subtotal} · {t('invoices.totals.tax')} {preview.taxTotal}
                    {' · '}{t('invoices.totals.discount')} {preview.discountAmount}</p>
                </>
              )}
          </div>
          {!stale && failed && <Button variant="outline" className="mt-2"
            onClick={() => setAttempt(previous => previous + 1)}>{t('draftReview.retry')}</Button>}
        </div>
      </div>
    </Modal>
  );
}
