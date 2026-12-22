import { expect, test } from '@playwright/test';
import { api, fixture, login } from './fixtures.ts';

for (const lines of [1, 100]) {
  test(`draft with ${lines} ${lines === 1 ? 'line' : 'lines'} previews and saves exactly one ordered replacement`, async ({ page, request }) => {
    const account = await fixture(request);
    const body = {
      customerId: account.customerId, currency: 'EUR', issueDate: '2026-12-18', dueDate: '2030-01-01',
      lineItems: Array.from({ length: lines }, (_, index) => ({
        description: 'Line ' + (index + 1), unitPrice: '50', quantity: '2', taxRate: '19',
      })),
    };
    const { id } = await account.post<{ id: string }>('/invoices', body);
    const path = '/invoices/' + id;
    const revisions: string[] = [];
    let previews = 0;
    page.on('request', r => {
      if (r.method() === 'PUT' && r.url() === api + path) revisions.push(r.headers()['x-draft-revision']);
      if (r.method() === 'POST' && r.url() === api + '/invoices/preview-totals') previews++;
    });
    await page.goto('/login');
    await login(page, account.email);
    await page.goto(path + '/edit');
    const totals = page.getByRole('status', { name: 'Total' });
    await expect(totals).toContainText(lines === 1 ? '€119.00' : '€11,900.00');
    const initial = previews;
    await page.getByRole('checkbox', { name: 'Autosave this draft' }).check();
    await expect(page.getByText(/Autosave is on/)).toBeVisible();
    const last = page.getByLabel('Unit price ' + lines, { exact: true });
    await last.fill('60.00');
    const expected = lines === 1 ? '€142.80' : '€11,923.80';
    await expect(totals).toContainText(expected);
    await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
    await expect(last).toBeFocused();
    expect(revisions).toEqual(['0']);
    expect(previews - initial).toBe(1);
    const result = await request.get(api + path, { headers: account.headers });
    expect(result.status()).toBe(200);
    const { data } = await result.json() as {
      data: { draftRevision: string; amountDue: string; lineItems: { description: string }[] };
    };
    expect(data.draftRevision).toBe('1');
    expect(data.amountDue).toBe(lines === 1 ? '142.80' : '11923.80');
    expect(data.lineItems.map(item => item.description)).toEqual(body.lineItems.map(item => item.description));
  });
}
