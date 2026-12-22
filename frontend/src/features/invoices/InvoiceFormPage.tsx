import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useFieldArray, useForm, useWatch, type Control } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { amounts, payloadFor, previewSchema, schema, type FormValues } from './draft/values';
import { useDraftEditor } from './draft/useDraftEditor';
import { DraftStatus } from './draft/DraftStatus';
import { useTranslation } from 'react-i18next';
import { toastApiError } from '@/lib/toastApiError';
import { toast } from 'sonner';
import { ArrowLeft, Plus, Trash2 } from 'lucide-react';

import { useCreateInvoice } from '@/hooks/useInvoices';
import { useCustomer } from '@/hooks/useCustomers';
import { CustomerCombobox } from '@/components/CustomerCombobox';
import { useTenant } from '@/hooks/useTenant';
import { previewTotals } from '@/api/invoices';
import type { Product } from '@/api/products';
import { ProductAutocompleteInput } from './ProductAutocompleteInput';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/PageHeader';
import { addDaysIso, formatCurrency, todayIso } from '@/lib/format';
import type { DocType } from '@/types/api';

const CURRENCIES = ['USD', 'EUR', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD', 'SEK', 'NZD', 'SGD', 'CNY', 'INR'];

const blankLine = () => ({
  description: '',
  quantity: '1',
  unitPrice: '0.00',
  taxRate: '0',
  discountPercent: '0',
});

export default function InvoiceFormPage({ docType = 'INVOICE' }: { docType?: DocType }) {
  const { id } = useParams<{ id: string }>();
  return <InvoiceForm key={docType + id} id={id} docType={docType} />;
}

function InvoiceForm({ id, docType }: { id?: string; docType: DocType }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { data: tenant, isPending: loadingTenant } = useTenant();
  const isEdit = !!id && id !== 'new';
  const invoiceId = isEdit ? id : undefined;

  const isEstimate = docType === 'ESTIMATE';
  const isCredit = docType === 'CREDIT_NOTE';
  const base = isEstimate ? '/estimates' : isCredit ? '/credit-notes' : '/invoices';
  const [pickedCustomer, setPickedCustomer] = useState<{ id: string; name: string } | null>(null);
  const create = useCreateInvoice();

  const today = todayIso();
  const defaultCurrency = tenant?.defaultCurrency ?? 'USD';
  const defaultTemplate = tenant?.defaultTemplate === 'modern' ? 'modern' : 'classic';
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      customerId: '',
      currency: defaultCurrency,
      template: defaultTemplate,
      issueDate: today,
      dueDate: addDaysIso(today, 30),
      discountAmount: '0.00',
      notes: '',
      terms: '',
      lineItems: [blankLine()],
    },
  });

  const {
    register,
    handleSubmit,
    control,
    reset,
    setValue,
    getValues,
    formState: { errors, isDirty, isSubmitting },
  } = form;
  const editor = useDraftEditor(invoiceId, docType, form, saved => {
    toast.success(t(isCredit ? 'creditNotes.updated' : isEstimate ? 'estimates.updated' : 'invoices.updated'));
    navigate(`${base}/${saved.id}`);
  });
  const existing = editor.context.base;
  const { fields, append, remove } = useFieldArray({ control, name: 'lineItems' });
  const customerIdValue = useWatch({ control, name: 'customerId' });
  const existingCustomer = useCustomer(editor.phase === 'retired' ? undefined : customerIdValue || undefined);
  const currency = useWatch({ control, name: 'currency' });
  const currencies = CURRENCIES.includes(currency) ? CURRENCIES : [currency, ...CURRENCIES];

  function applyProduct(index: number, product: Product) {
    setValue(`lineItems.${index}.description`, product.name, {
      shouldValidate: true,
      shouldDirty: true,
    });
    setValue(`lineItems.${index}.unitPrice`, String(product.unitPrice), { shouldDirty: true });
    setValue(`lineItems.${index}.taxRate`, String(product.taxRate), { shouldDirty: true });
  }

  const seen = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (isEdit || loadingTenant) return;
    const source = `${defaultCurrency}:${defaultTemplate}`;
    if (seen.current === source) return;
    seen.current = source;
    if (!isDirty) reset({ ...getValues(), currency: defaultCurrency, template: defaultTemplate });
  }, [reset, getValues, isEdit, isDirty, loadingTenant, defaultCurrency, defaultTemplate]);

  async function onCreate(values: FormValues) {
    try {
      const saved = await create.mutateAsync(payloadFor(values, docType));
      toast.success(t(isEstimate ? 'estimates.createdToast' : 'invoices.created'));
      navigate(`${base}/${saved.id}`);
    } catch (err) {
      toastApiError(err, t('auth.errors.default'));
    }
  }

  if (isEdit ? editor.loading : loadingTenant) {
    return <div className="text-muted-foreground">{t('common.loading')}</div>;
  }
  if ((isEdit && !existing) || (isCredit && !existing?.creditedInvoiceId)) {
    return (
      <div role="alert" className="space-y-3">
        <p>{t(editor.phase === 'loading' ? 'common.loadFailed' :
          editor.phase === 'closed' ? 'draftEditor.closed' :
          editor.phase === 'unavailable' ? 'draftEditor.unavailable' : 'draftEditor.missing')}</p>
        {editor.phase === 'loading' && (
          <Button variant="outline" onClick={editor.retry}>{t('draftEditor.retry')}</Button>
        )}
        <Button variant="outline" onClick={() => navigate(base)}>{t('common.back')}</Button>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title={
          isEdit
            ? t(isCredit ? 'creditNotes.editTitle' : isEstimate ? 'estimates.editTitle' : 'invoices.editTitle')
            : t(isEstimate ? 'estimates.createTitle' : 'invoices.createTitle')
        }
        actions={
          <Button variant="outline" onClick={() => navigate(base)}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            {t('common.back')}
          </Button>
        }
      />

      {isEdit && <DraftStatus editor={editor} />}
      <form onSubmit={event => {
        event.preventDefault();
        if (isEdit) void editor.save();
        else void handleSubmit(onCreate)(event);
      }} className="grid max-w-4xl gap-6" noValidate>
        <fieldset className="grid min-w-0 gap-6" disabled={isEdit && editor.readOnly}>
        <Card>
          <CardHeader>
            <CardTitle>{t('invoices.section.metadata')}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="invoice-customer">{t('invoices.fields.customer')}</Label>
              {isCredit ? (
                <Input id="invoice-customer" value={existingCustomer.data?.name ?? existing?.customerId ?? ''} readOnly />
              ) : (
                <CustomerCombobox
                  inputId="invoice-customer"
                  selectedId={customerIdValue}
                  selectedName={pickedCustomer?.id === customerIdValue ? pickedCustomer.name : existingCustomer.data?.name}
                  invalid={!!errors.customerId || editor.phase === 'customerMissing'}
                  placeholder={t('invoices.fields.customerPlaceholder')}
                  onSelect={(c) => {
                    setPickedCustomer(c ? { id: c.id, name: c.name } : null);
                    setValue('customerId', c?.id ?? '', { shouldValidate: true, shouldDirty: true });
                  }}
                />
              )}
              {errors.customerId && (
                <p className="text-xs text-destructive">{t('invoices.fields.customerRequired')}</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="invoice-currency">{t('invoices.fields.currency')}</Label>
              <select id="invoice-currency" disabled={isCredit}
                className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                {...register('currency')}
              >
                {currencies.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="invoice-discountAmount">{t('invoices.fields.discountAmount')}</Label>
              <Input id="invoice-discountAmount" inputMode="decimal"
                aria-invalid={!!errors.discountAmount} {...register('discountAmount')} />
              {errors.discountAmount && (
                <p role="alert" className="text-xs text-destructive">{t('auth.errors.VALIDATION_FAILED')}</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="invoice-issueDate">{t('invoices.fields.issueDate')} *</Label>
              <Input id="invoice-issueDate" type="date" aria-invalid={!!errors.issueDate} {...register('issueDate')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="invoice-dueDate">{t('invoices.fields.dueDate')} *</Label>
              <Input id="invoice-dueDate" type="date" aria-invalid={!!errors.dueDate} {...register('dueDate')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="invoice-template">{t('invoices.fields.template')}</Label>
              <select id="invoice-template"
                className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                {...register('template')}
              >
                <option value="classic">{t('invoices.template.classic')}</option>
                <option value="modern">{t('invoices.template.modern')}</option>
              </select>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle>{t('invoices.section.lineItems')}</CardTitle>
            <Button type="button" variant="outline" size="sm" onClick={() => { editor.rowsChanged(); append(blankLine()); }}>
              <Plus className="mr-1 h-4 w-4" />
              {t('invoices.addLineItem')}
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {fields.map((field, index) => (
              <div key={field.id} className="grid grid-cols-12 items-end gap-2">
                <div className="col-span-12 space-y-1.5 sm:col-span-5">
                  {index === 0 && <Label className="text-xs">{t('invoices.fields.description')}</Label>}
                  <ProductAutocompleteInput
                    label={`${t('invoices.fields.description')} ${index + 1}`}
                    placeholder={t('invoices.fields.descriptionPlaceholder')}
                    invalid={!!errors.lineItems?.[index]?.description}
                    registration={register(`lineItems.${index}.description`)}
                    onPick={(product) => applyProduct(index, product)}
                  />
                </div>
                <div className="col-span-3 space-y-1.5 sm:col-span-1">
                  {index === 0 && <Label className="text-xs">{t('invoices.fields.qty')}</Label>}
                  <Input inputMode="decimal" aria-label={`${t('invoices.fields.qty')} ${index + 1}`}
                    aria-invalid={!!errors.lineItems?.[index]?.quantity} {...register(`lineItems.${index}.quantity`)} />
                </div>
                <div className="col-span-3 space-y-1.5 sm:col-span-2">
                  {index === 0 && <Label className="text-xs">{t('invoices.fields.unitPrice')}</Label>}
                  <Input inputMode="decimal" aria-label={`${t('invoices.fields.unitPrice')} ${index + 1}`}
                    aria-invalid={!!errors.lineItems?.[index]?.unitPrice} {...register(`lineItems.${index}.unitPrice`)} />
                </div>
                <div className="col-span-3 space-y-1.5 sm:col-span-1">
                  {index === 0 && <Label className="text-xs">{t('invoices.fields.taxPct')}</Label>}
                  <Input inputMode="decimal" aria-label={`${t('invoices.fields.taxPct')} ${index + 1}`}
                    aria-invalid={!!errors.lineItems?.[index]?.taxRate} {...register(`lineItems.${index}.taxRate`)} />
                </div>
                <div className="col-span-3 space-y-1.5 sm:col-span-2">
                  {index === 0 && <Label className="text-xs">{t('invoices.fields.discPct')}</Label>}
                  <Input inputMode="decimal" aria-label={`${t('invoices.fields.discPct')} ${index + 1}`}
                    aria-invalid={!!errors.lineItems?.[index]?.discountPercent} {...register(`lineItems.${index}.discountPercent`)} />
                </div>
                <div className="col-span-12 sm:col-span-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t('common.delete')}
                    disabled={fields.length === 1}
                    onClick={() => { editor.rowsChanged(); remove(index); }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ))}
            {errors.lineItems && (
              <p role="alert" className="text-xs text-destructive">{t('auth.errors.VALIDATION_FAILED')}</p>
            )}
            <TotalsPanel control={control} locale={i18n.language} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('invoices.section.notesAndTerms')}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="invoice-notes">{t('invoices.fields.notes')}</Label>
              <Textarea id="invoice-notes" rows={3} aria-invalid={!!errors.notes}
                aria-describedby={errors.notes ? 'invoice-notes-error' : undefined} {...register('notes')} />
              {errors.notes && (
                <p id="invoice-notes-error" className="text-xs text-destructive">{t('draftEditor.textLimit')}</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="invoice-terms">{t('invoices.fields.terms')}</Label>
              <Textarea id="invoice-terms" rows={3} aria-invalid={!!errors.terms}
                aria-describedby={errors.terms ? 'invoice-terms-error' : undefined} {...register('terms')} />
              {errors.terms && (
                <p id="invoice-terms-error" className="text-xs text-destructive">{t('draftEditor.textLimit')}</p>
              )}
            </div>
          </CardContent>
        </Card>

        </fieldset>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => navigate(base)}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={isEdit ? !editor.canSave : isSubmitting}>
            {isSubmitting || editor.saving ? t('common.saving') : t('invoices.saveDraft')}
          </Button>
        </div>
      </form>
    </div>
  );
}

function TotalsPanel({ control, locale }: { control: Control<FormValues>; locale: string }) {
  const { t } = useTranslation();
  const lineItems = useWatch({ control, name: 'lineItems' });
  const discount = useWatch({ control, name: 'discountAmount' });
  const currency = useWatch({ control, name: 'currency' }) || 'USD';

  const payload = useMemo(() => {
    const result = previewSchema.safeParse({ lineItems, discountAmount: discount });
    return result.success ? amounts(result.data) : null;
  }, [lineItems, discount]);
  const [preview, setPreview] = useState<{
    request: NonNullable<typeof payload>;
    totals: Awaited<ReturnType<typeof previewTotals>> | null;
  }>();

  useEffect(() => {
    if (!payload) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void previewTotals(payload, controller.signal).then(
        (totals) => {
          if (!controller.signal.aborted) setPreview({ request: payload, totals });
        },
        () => {
          if (!controller.signal.aborted) setPreview({ request: payload, totals: null });
        },
      );
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [payload]);

  // Hide old totals on the very first render after an edit, before the debounce.
  const totals = preview?.request === payload ? preview.totals : undefined;
  return (
    <div role="status" aria-label={t('invoices.totals.total')}
      className="ml-auto mt-4 max-w-xs space-y-1 rounded-md bg-muted/40 p-4 text-sm">
      {!payload ? t('invoices.previewHint') : totals === null ? t('invoices.previewFailed')
        : !totals ? t('common.loading') : (
        <>
          <Row label={t('invoices.totals.subtotal')} value={formatCurrency(totals.subtotal, currency, locale)} />
          <Row label={t('invoices.totals.tax')} value={formatCurrency(totals.taxTotal, currency, locale)} />
          <Row label={t('invoices.totals.discount')} value={formatCurrency(totals.discountAmount, currency, locale)} />
          <div className="my-2 border-t" />
          <Row
            label={t('invoices.totals.total')}
            value={formatCurrency(totals.total, currency, locale)}
            bold
          />
        </>
      )}
    </div>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={`flex justify-between ${bold ? 'font-semibold' : ''}`}>
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}
