import type { Invoice } from '@/types/api';

export function draft(revision = '0', changes: Partial<Invoice> = {}): Invoice {
  return {
    id: 'i1', docType: 'INVOICE', draftRevision: revision, status: 'DRAFT', invoiceNumber: 'INV-1',
    customerId: '00000000-0000-4000-8000-000000000001', currency: 'EUR',
    issueDate: '2026-07-01', dueDate: '2026-07-31', template: 'classic',
    lineItems: [{ description: 'Design', quantity: '2', unitPrice: '50.00', taxRate: '19', discountPercent: '0' }],
    subtotal: '100', discountAmount: '0', total: '119.00', taxTotal: '19.00', amountDue: '119.00',
    amountPaid: '0', creditedAmount: '0', overpayment: '0', notes: null, terms: null,
    convertedInvoiceId: null, creditedInvoiceId: null, publicToken: null,
    sentAt: null, viewedAt: null, paidAt: null, createdAt: '2026-07-01', updatedAt: '2026-07-01',
    ...changes,
  };
}
