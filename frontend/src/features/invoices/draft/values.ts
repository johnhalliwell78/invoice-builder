import { z } from 'zod';
import type { InvoicePayload } from '@/api/invoices';
import type { DocType, Invoice } from '@/types/api';

// Match InvoiceRequest and LineItemRequest. Preserve decimal text all the
// way to the server, including signed unit prices for adjustments.
const unitPrice = z.string().regex(/^-?(?:\d{1,13}(?:\.\d{0,2})?|\.\d{1,2})$/);
const quantity = z.string().regex(/^(?:\d{1,7}(?:\.\d{0,3})?|\.\d{1,3})$/)
  .refine(s => Number(s) > 0);
const percentage = z.string().regex(/^(?:\d{1,3}(?:\.\d{0,2})?|\.\d{1,2})$/)
  .refine(s => Number(s) <= 100).or(z.literal('')).optional();

export const schema = z.object({
  // Keep preview and submit on the same schema.
  customerId: z.string().uuid(),
  currency: z.string().length(3),
  template: z.enum(['classic', 'modern']),
  issueDate: z.string().min(1),
  dueDate: z.string().min(1),
  discountAmount: unitPrice.refine(s => Number(s) >= 0).or(z.literal('')).optional(),
  notes: z.string().max(4000).optional(),
  terms: z.string().max(4000).optional(),
  lineItems: z
    .array(
      z.object({
        description: z.string().trim().min(1).max(500),
        quantity,
        unitPrice,
        taxRate: percentage,
        discountPercent: percentage,
      }),
    )
    .min(1, 'Add at least one line item'),
});
// Wire data must be complete before it can replace the form's base.
export const editableDetail = schema.extend({
  invoiceNumber: z.string().min(1),
  issueDate: z.string().date(),
  dueDate: z.string().date(),
  discountAmount: z.string().min(1),
  notes: z.string().nullable(),
  terms: z.string().nullable(),
  total: z.string().min(1),
});

export type FormValues = z.infer<typeof schema>;
export const previewSchema = schema.pick({ lineItems: true, discountAmount: true });

export function amounts(values: Pick<FormValues, 'lineItems' | 'discountAmount'>) {
  return {
    discountAmount: values.discountAmount || '0',
    lineItems: values.lineItems.map((li) => ({
      ...li, taxRate: li.taxRate || '0', discountPercent: li.discountPercent || '0',
    })),
  };
}

export function fromInvoice(doc: Invoice): FormValues {
  return {
    customerId: doc.customerId,
    currency: doc.currency,
    template: doc.template === 'modern' ? 'modern' : 'classic',
    issueDate: doc.issueDate,
    dueDate: doc.dueDate,
    discountAmount: String(doc.discountAmount ?? 0),
    notes: doc.notes ?? '',
    terms: doc.terms ?? '',
    lineItems: doc.lineItems.map(line => ({
      description: line.description,
      quantity: String(line.quantity),
      unitPrice: String(line.unitPrice),
      taxRate: String(line.taxRate ?? 0),
      discountPercent: String(line.discountPercent ?? 0),
    })),
  };
}

export function payloadFor(values: FormValues, docType: DocType, base?: Invoice): InvoicePayload {
  const fixed = docType === 'CREDIT_NOTE' ? base : undefined;
  return {
    customerId: fixed?.customerId ?? values.customerId,
    currency: fixed?.currency ?? values.currency,
    template: values.template,
    issueDate: values.issueDate,
    dueDate: values.dueDate,
    ...amounts(values),
    notes: values.notes || undefined,
    terms: values.terms || undefined,
    docType,
  };
}
