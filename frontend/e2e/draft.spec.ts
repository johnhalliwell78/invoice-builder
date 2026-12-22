import { expect, test } from '@playwright/test';
import { api, button, fixture, login } from './fixtures.ts';

test('two tabs: a stale note cannot roll the corrected amounts back', async ({ page, context, request }) => {
  const account = await fixture(request);
  const draft = await account.post<{ id: string }>('/invoices', {
    customerId: account.customerId, currency: 'EUR', issueDate: '2026-12-18', dueDate: '2030-01-01',
    lineItems: [{ description: 'Design', unitPrice: '50.00', quantity: '2', taxRate: '19' }],
  });
  const path = '/invoices/' + draft.id;
  await page.goto('/login');
  await login(page, account.email);
  const other = await context.newPage();
  for (const editor of [page, other]) {
    await editor.goto(path + '/edit');
    await expect(editor.getByLabel('Unit price 1', { exact: true })).toHaveValue(/^50(?:\.00?)?$/);
  }
  const attempts: string[] = [];
  for (const editor of [page, other]) {
    editor.on('request', r => {
      if (r.method() === 'PUT' && r.url() === api + path) attempts.push(r.headers()['x-draft-revision']);
    });
  }
  await other.locator('#invoice-notes').fill('Leave this note in the editor');
  await page.getByLabel('Unit price 1', { exact: true }).fill('60.00');
  await button(page, 'Save draft').click();
  await expect(page).toHaveURL(new RegExp(path + '$'));
  const put = other.waitForResponse(r => r.url() === api + path && r.request().method() === 'PUT');
  await button(other, 'Save draft').click();
  const response = await put;
  const status = response.status();
  expect(await response.json()).toMatchObject({ code: 'DRAFT_REVISION_CONFLICT' });
  expect(attempts).toEqual(['0', '0']);
  const current = await request.get(api + path, { headers: account.headers });
  const { data } = await current.json() as {
    data: { draftRevision: string; total: number; notes: string | null };
  };
  expect(data.draftRevision).toBe('1');
  expect({ status, total: String(data.total), notes: data.notes }).toEqual({
    status: 409, total: '142.8', notes: null,
  });
  await expect(other.locator('#invoice-notes')).toHaveValue('Leave this note in the editor');
  await button(other, 'Discard my edits and reload').click();
  await expect(other.getByLabel('Unit price 1', { exact: true })).toHaveValue(/^60(?:\.00?)?$/);
  await expect(other.locator('#invoice-notes')).toHaveValue('');
  expect(attempts).toHaveLength(2);
});
