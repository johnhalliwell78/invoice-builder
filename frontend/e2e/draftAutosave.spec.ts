import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { api, button, fixture, login, web } from './fixtures.ts';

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

type OpenDraft = Awaited<ReturnType<typeof openDraft>>;

async function competingEdit(request: APIRequestContext, a: OpenDraft, revision = '0') {
  const edit = await request.put(a.url, {
    headers: { ...a.headers, 'X-Draft-Revision': revision },
    data: {
      customerId: a.customerId, currency: 'EUR', issueDate: '2026-12-18', dueDate: '2030-01-01',
      lineItems: [{ description: 'Reviewed price', quantity: '2', unitPrice: '60.00', taxRate: '19' }],
    },
  });
  expect(edit.status()).toBe(200);
}

function gate() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}

test('a stale autosave waits for review, Apply and a separate keyboard Save', async ({ page, request }) => {
  const a = await openDraft(page, request);
  await enable(page);
  await competingEdit(request, a);
  await a.notes.fill('Keep this');
  await button(page, 'Review changes').click();
  expect(a.puts).toEqual([{ revision: '0', notes: 'Keep this' }]);
  expect(await a.updates()).toBe(1);
  await expect(page.getByRole('status', { name: 'Selected result' })).toContainText('€142.80 EUR');
  await expect(button(page, 'Apply to form')).toBeEnabled();
  await button(page, 'Apply to form').press('Enter');
  await expect(page.getByText(/Choices applied/)).toBeFocused();
  await expect(toggle(page)).toBeDisabled();
  await expect(page.getByLabel('Unit price 1', { exact: true })).toHaveValue(/^60(?:\.00?)?$/);
  await page.waitForTimeout(2100);
  expect(a.puts).toHaveLength(1);
  await button(page, 'Save draft').press('Enter');
  await expect(page).toHaveURL(new RegExp(a.path + '$'));
  expect(a.puts.map(p => p.revision)).toEqual(['0', '1']);
  expect(await a.updates()).toBe(2);
  expect(await a.read()).toMatchObject({ draftRevision: '2', notes: 'Keep this', total: 142.8 });
});

test('lost acknowledgement and failed read never replay, even when the note matches', async ({ page, request }) => {
  const a = await openDraft(page, request);
  await enable(page);
  let reads = 0;
  await page.route(a.url, async route => {
    if (route.request().method() === 'PUT') {
      expect((await route.fetch()).status()).toBe(200);
      return route.abort('failed');
    }
    if (route.request().method() === 'GET' && ++reads === 1) return route.abort('failed');
    await route.continue();
  });
  await a.notes.fill('Verify me');
  await expect(page.getByRole('alert')).toContainText('Save unconfirmed');
  await expect(button(page, 'Save draft')).toBeDisabled();
  await expect(toggle(page)).not.toBeChecked();
  await button(page, 'Retry read').click();
  await expect(button(page, 'Review changes')).toBeVisible();
  await expect(a.notes).toHaveValue('Verify me');
  await page.waitForTimeout(2100);
  expect(a.puts).toHaveLength(1);
  expect(reads).toBe(2);
  await button(page, 'Discard my edits and reload').click();
  await expect(toggle(page)).toBeEnabled();
  await expect(toggle(page)).not.toBeChecked();
  expect(await a.updates()).toBe(1);
  expect(await a.read()).toMatchObject({ draftRevision: '1', notes: 'Verify me' });
});

test('offline and SPA navigation pause writes until another verified opt-in', async ({ page, request, context }) => {
  const a = await openDraft(page, request);
  await enable(page);
  await a.notes.fill('Before disconnect');
  await context.setOffline(true);
  try {
    await expect(toggle(page)).not.toBeChecked();
    await expect(page.getByText(/Autosave paused/)).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
  await page.waitForTimeout(2150);
  expect(a.puts).toHaveLength(0);
  await enable(page);
  await button(page, 'Back').press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(toggle(page)).not.toBeChecked();
  await page.waitForTimeout(2150);
  expect(a.puts).toHaveLength(0);
  expect(await a.updates()).toBe(0);
  await enable(page);
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  await button(page, 'Save draft').press('Enter');
  await expect(page).toHaveURL(new RegExp(a.path + '$'));
  expect(a.puts).toHaveLength(1);
  expect(await a.updates()).toBe(1);
});

test('a same-account refresh repeats only the original body and revision', async ({ page, request }) => {
  const a = await openDraft(page, request);
  await enable(page);
  const bodies: (string | null)[] = [];
  let refreshes = 0;
  page.on('request', r => { if (r.url() === api + '/auth/refresh' && r.method() === 'POST') refreshes++; });
  await page.route(a.url, async route => {
    if (route.request().method() !== 'PUT') return route.continue();
    bodies.push(route.request().postData());
    if (bodies.length === 1) {
      return route.fulfill({
        status: 401, json: {},
        headers: { 'Access-Control-Allow-Origin': web, 'Access-Control-Allow-Credentials': 'true' },
      });
    }
    await route.continue();
  });
  await a.notes.fill('Same account');
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  expect(a.puts.map(p => p.revision)).toEqual(['0', '0']);
  expect(bodies[1]).toBe(bodies[0]);
  expect(refreshes).toBe(1);
  expect(await a.updates()).toBe(1);
  expect(await a.read()).toMatchObject({ draftRevision: '1', notes: 'Same account' });
});

test('a conflict arriving after account replacement cannot read or write into the new session', async ({ page, request }) => {
  const a = await openDraft(page, request);
  const b = await fixture(request);
  await enable(page);
  await competingEdit(request, a);
  const pending = gate();
  const release = gate();
  const returned = gate();
  let reads = 0;
  await page.route(a.url, async route => {
    if (route.request().method() === 'GET') reads++;
    if (route.request().method() !== 'PUT') return route.continue();
    const response = await route.fetch();
    expect(response.status()).toBe(409);
    pending.release();
    await release.promise;
    await route.fulfill({ response });
    returned.release();
  });
  await a.notes.fill('Account A only');
  await pending.promise;
  await button(page, 'Sign out').click();
  await expect(page).toHaveURL(/\/login$/);
  await login(page, b.email);
  await page.getByRole('link', { name: 'Invoices', exact: true }).click();
  await expect(page.getByText(b.customer)).toBeVisible();
  release.release();
  await returned.promise;
  await page.getByRole('link', { name: 'Customers', exact: true }).click();
  await expect(page.getByText(b.customer)).toBeVisible();
  expect(reads).toBe(0);
  expect(a.puts).toHaveLength(1);
  expect(await a.updates()).toBe(1);
  expect((await b.read()).draftRevision).toBe('0');
  await expect(button(page, 'Review changes')).toHaveCount(0);
});

test('turning off during a 401 refresh prevents a second automatic dispatch', async ({ page, request }) => {
  const a = await openDraft(page, request);
  await enable(page);
  const renewing = gate();
  const release = gate();
  await page.route(a.url, async route => {
    if (route.request().method() !== 'PUT' || a.puts.length !== 1) return route.continue();
    await route.fulfill({
      status: 401, json: {},
      headers: { 'Access-Control-Allow-Origin': web, 'Access-Control-Allow-Credentials': 'true' },
    });
  });
  await page.route(api + '/auth/refresh', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch();
    renewing.release();
    await release.promise;
    await route.fulfill({ response });
  });
  await a.notes.fill('Paused during refresh');
  await renewing.promise;
  await toggle(page).uncheck();
  release.release();
  await expect(button(page, 'Save draft')).toBeEnabled();
  expect(a.puts).toHaveLength(1);
  expect(await a.updates()).toBe(0);
  await expect(a.notes).toHaveValue('Paused during refresh');
  await expect(page.getByText('Unsaved changes', { exact: true })).toBeVisible();
  await button(page, 'Save draft').press('Enter');
  await expect(page).toHaveURL(new RegExp(a.path + '$'));
  expect(a.puts.map(item => item.revision)).toEqual(['0', '0']);
  expect(await a.updates()).toBe(1);
});
