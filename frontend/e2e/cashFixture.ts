import type { APIRequestContext, Page } from '@playwright/test';
import { fixture, login, type Invoice } from './fixtures.ts';

export const path = '/reports/cash-activity';
export const header = 'transaction_id,booked_on,reference,amount,currency';

export async function cashFixture(request: APIRequestContext, complete = true) {
  const today = new Date().toISOString().slice(0, 10);
  const dates = { issueDate: today, dueDate: today };
  const account = await fixture(request, dates);
  const { post, customerId } = account;
  async function receive(draft: Invoice, amounts: string[]) {
    const url = '/invoices/' + draft.id;
    const invoice = await post<Invoice>(url + '/send', { skipEmail: true }, draft.draftRevision);
    const payments = [];
    for (const amount of amounts) {
      payments.push(
        await post<{ id: string }>(url + '/payments', {
          method: 'BANK_TRANSFER',
          paidOn: today,
          amount,
        }),
      );
    }
    return { invoice, payments };
  }
  const first = await receive(account.draft, ['100.00']);
  const ids = first.payments.map((payment) => payment.id);
  const numbers = [first.invoice.invoiceNumber];
  const lines = [['T1', today, numbers[0], '100.00', 'EUR']];
  async function reverse(id: string) {
    await post('/invoices/payments/' + id + '/reverse', { amount: '10.00', reason: 'REFUND' });
  }
  if (complete) {
    for (const [index, price] of ['100.00', '25.00', '75.00', '40.00', '60.00'].entries()) {
      const currency = index === 3 ? 'USD' : 'EUR';
      const draft = await post<Invoice>('/invoices', {
        customerId,
        currency,
        ...dates,
        lineItems: [{ description: 'Synthetic work', unitPrice: price, quantity: '1' }],
      });
      const { invoice, payments } = await receive(
        draft,
        index === 0 ? ['50.00', '50.00'] : [price],
      );
      ids.push(...payments.map((payment) => payment.id));
      numbers.push(invoice.invoiceNumber);
      if (index === 2) await reverse(payments[0].id);
    }
    lines.push(
      ['T2', today, numbers[1], '50.00', 'EUR'],
      ['T3', today, numbers[2], '25.00', 'EUR'],
      ['T3', today, numbers[2], '25.00', 'EUR'],
      ['T4', today, numbers[3], '75.00', 'EUR'],
      ['T5', today, numbers[4], '40.00', 'USD'],
      ['T6', today, 'UNRECORDED', '99.00', 'EUR'],
      ['T7', today, numbers[5], '60.00', 'USD'],
      ['T8', today, 'DEBIT', '-30.00', 'EUR'],
    );
  }
  return {
    ...account,
    today,
    ids,
    numbers,
    lines,
    reverseFirst: () => reverse(first.payments[0].id),
    csv: [header, ...lines.map((row) => row.join(','))].join('\n'),
  };
}

export async function openCash(page: Page, email: string) {
  await page.goto(path);
  await login(page, email);
  await page.getByRole('table', { name: 'Cash movements' }).waitFor();
}

export function selectFile(page: Page, text: string, name = 'transfers.csv') {
  return page
    .getByLabel('Statement CSV')
    .setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
}
