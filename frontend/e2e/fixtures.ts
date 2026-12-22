import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, type APIRequestContext, type Page } from '@playwright/test';

export const api = 'http://127.0.0.1:18080/api/v1';
export const mailpit = 'http://127.0.0.1:18026/api/v1';
export const web = 'http://127.0.0.1:15173';
const password = 'TestOnly9!' + randomUUID();
export type Invoice = {
  draftRevision: string;
  id: string;
  publicToken: string;
  invoiceNumber: string;
  amountDue: string;
  status: string;
};

export async function fixture(
  request: APIRequestContext,
  dates?: { issueDate: string; dueDate: string },
) {
  const id = randomUUID();
  const email = `owner-${id}@example.test`;
  const recipient = `recipient-${id}@example.test`;
  const customer = `Customer ${id}`;
  const description = 'Synthetic subscription';
  const auth = await request.post(api + '/auth/register', {
    data: {
      email,
      password,
      fullName: 'Test Owner',
      tenantName: 'Studio ' + id,
      defaultCurrency: 'EUR',
    },
  });
  expect(auth.ok(), 'Register synthetic tenant').toBeTruthy();
  const {
    data: { accessToken },
  } = (await auth.json()) as { data: { accessToken: string } };
  const headers = { Authorization: `Bearer ${accessToken}` };
  async function post<T>(path: string, data: object, revision?: string) {
    const res = await request.post(api + path, {
      data, headers: revision === undefined ? headers : { ...headers, 'X-Draft-Revision': revision },
    });
    expect(res.status(), path).toBeLessThan(300);
    return ((await res.json()) as { data: T }).data;
  }
  const { id: customerId } = await post<{ id: string }>('/customers', {
    name: customer,
    email: recipient,
  });
  const draft = await post<Invoice>('/invoices', {
    customerId,
    currency: 'EUR',
    issueDate: dates?.issueDate ?? '2026-12-18',
    dueDate: dates?.dueDate ?? '2030-01-01',
    lineItems: [{ description, unitPrice: '100.00', quantity: '1' }],
  });
  const path = '/invoices/' + draft.id;
  async function read() {
    const res = await request.get(api + path, { headers });
    expect(res.status()).toBe(200);
    return ((await res.json()) as { data: Invoice }).data;
  }
  return { email, headers, customerId, customer, recipient, path, description, draft, post, read };
}

export async function login(page: Page, email: string) {
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
}

export function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

export function balance(page: Page) {
  return page
    .locator('dl div')
    .filter({ has: page.getByText('Outstanding balance', { exact: true }) })
    .locator('dd');
}

export async function scan(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const failures = result.violations.flatMap((rule) =>
    rule.nodes.map((node) => [rule.id, node.target, node.failureSummary]),
  );
  expect.soft(failures).toEqual([]);
}

function offset(day: string, days: number) {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export async function seed(request: APIRequestContext) {
  const account = await fixture(request);
  const { customerId, headers, post, path } = account;
  const current = await request.get(api + '/receivables', { headers });
  expect(current.status()).toBe(200);
  const {
    data: { businessDate },
  } = (await current.json()) as { data: { businessDate: string } };
  const doc = (currency: string, days: number, unitPrice: string) => ({
    customerId,
    currency,
    issueDate: offset(businessDate, -45),
    dueDate: offset(businessDate, -days),
    lineItems: [{ description: 'Synthetic subscription', quantity: '1', unitPrice }],
  });
  const update = async (url: string, draft: Invoice, data: ReturnType<typeof doc>) => {
    const res = await request.put(api + url, { data, headers: { ...headers, 'X-Draft-Revision': draft.draftRevision } });
    expect(res.status(), url).toBe(200);
    return ((await res.json()) as { data: Invoice }).data;
  };
  const edited = await update(path, account.draft, doc('EUR', 31, '100.00'));
  const invoice = await post<Invoice>(path + '/send', { skipEmail: true }, edited.draftRevision);
  const note = await post<Invoice>(path + '/credit-note', {});
  const reviewed = await update('/invoices/' + note.id, note, doc('EUR', 0, '20.00'));
  await post('/invoices/' + note.id + '/issue-credit-note', {}, reviewed.draftRevision);
  await post(path + '/payments', { amount: '30.00', method: 'CASH' });
  for (const data of [doc('EUR', 0, '40.00'), doc('USD', 1, '70.00')]) {
    const other = await post<Invoice>('/invoices', data);
    await post('/invoices/' + other.id + '/send', { skipEmail: true }, other.draftRevision);
  }
  return { ...account, invoice, due: offset(businessDate, -31) };
}
