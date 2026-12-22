import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { api, button, fixture, login } from './fixtures.ts';

const toggle = (page: Page) => page.getByRole('checkbox', { name: 'Autosave this draft' });

async function openDraft(page: Page, request: APIRequestContext) {
  const account = await fixture(request);
  const url = api + account.path;
  await page.goto('/login');
  await login(page, account.email);
  const puts: { revision: string; notes: string }[] = [];
  const creates: string[] = [];
  page.on('request', r => {
    if (r.method() === 'POST' && r.url() === api + '/invoices') creates.push(r.method());
    if (r.method() === 'PUT' && r.url() === url) {
      puts.push({ revision: r.headers()['x-draft-revision'], notes: (r.postDataJSON() as { notes: string }).notes });
    }
  });
  const updates = async () => {
    const res = await request.get(api + '/audit-logs/entity/Invoice/' + account.draft.id, { headers: account.headers });
    expect(res.status()).toBe(200);
    const { data } = await res.json() as { data: { action: string }[] };
    return data.filter(entry => entry.action === 'UPDATE').length;
  };
  await page.goto(account.path + '/edit');
  await expect(toggle(page)).not.toBeChecked();
  return { ...account, notes: page.locator('#invoice-notes'), puts, creates, updates, url };
}

async function enable(page: Page) {
  await toggle(page).check();
  await expect(page.getByText(/Autosave is on/)).toBeVisible();
}

test('opt-in waits for quiet, writes the settled note once and keeps keyboard focus', async ({ page, request }) => {
  const a = await openDraft(page, request);
  await a.notes.fill('Manual only');
  await page.waitForTimeout(2100);
  expect(a.puts).toHaveLength(0);
  await enable(page);
  await a.notes.fill('');
  await a.notes.pressSequentially('0123456789', { delay: 100 });
  expect(a.puts).toHaveLength(0);
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  await expect(a.notes).toBeFocused();
  await expect(a.notes).toHaveValue('0123456789');
  expect(a.puts).toEqual([{ revision: '0', notes: '0123456789' }]);
  expect(await a.updates()).toBe(1);
  expect(await a.read()).toMatchObject({ draftRevision: '1', notes: '0123456789' });
  await page.getByLabel('Unit price 1', { exact: true }).fill('100.0');
  await expect(page.getByText('Unsaved changes', { exact: true })).toBeVisible();
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  await button(page, 'Cancel').click();
  await expect(page).toHaveURL(/\/invoices$/);
  expect(a.puts).toHaveLength(1);
  expect(a.creates).toHaveLength(0);
  expect(await a.updates()).toBe(1);
});

test('typing through a delayed success creates one successor on the returned version', async ({ page, request }) => {
  const a = await openDraft(page, request);
  await enable(page);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(a.url, async route => {
    if (route.request().method() !== 'PUT' || a.puts.length !== 1) return route.continue();
    const response = await route.fetch();
    await gate;
    await route.fulfill({ response });
  });
  await a.notes.fill('First');
  await expect.poll(a.updates).toBe(1);
  await a.notes.fill('Interim');
  await page.waitForTimeout(2150);
  await a.notes.fill('Current');
  expect(a.puts).toHaveLength(1);
  release();
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  await expect(a.notes).toHaveValue('Current');
  expect(a.puts).toEqual([{ revision: '0', notes: 'First' }, { revision: '1', notes: 'Current' }]);
  expect(await a.updates()).toBe(2);
  expect(await a.read()).toMatchObject({ draftRevision: '2', notes: 'Current' });
});

test('new documents, estimates and credits stay manual', async ({ page, request }) => {
  const a = await openDraft(page, request);
  const estimate = await a.post<{ id: string }>('/invoices', {
    customerId: a.customerId, currency: 'EUR', issueDate: '2026-12-18', dueDate: '2030-01-01',
    docType: 'ESTIMATE', lineItems: [{ description: 'Estimate', unitPrice: '50', quantity: '1' }],
  });
  await a.post(a.path + '/send', { skipEmail: true }, '0');
  const note = await a.post<{ id: string }>(a.path + '/credit-note', {});
  const puts: string[] = [];
  page.on('request', r => { if (r.method() === 'PUT') puts.push(r.url()); });
  for (const path of ['/invoices/new', '/estimates/' + estimate.id + '/edit', '/credit-notes/' + note.id + '/edit']) {
    await page.goto(path);
    await expect(a.notes).toBeVisible();
    await expect(toggle(page)).toHaveCount(0);
    await a.notes.fill('Manual');
    await page.waitForTimeout(2100);
  }
  expect(puts).toHaveLength(0);
  expect(a.creates).toHaveLength(0);
});
