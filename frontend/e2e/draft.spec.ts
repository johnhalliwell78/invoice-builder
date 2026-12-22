import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { api, button, fixture, login, mailpit, web } from './fixtures.ts';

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

test('stale Send sends nothing, fresh confirmation sends exactly once', async ({ page, request, context }) => {
  const a = await fixture(request);
  const b = await fixture(request);
  const second = await context.newPage();
  await second.goto('/login');
  await expect(second.getByLabel('Password', { exact: true })).toBeVisible();
  const attempts: string[] = [];
  const sendUrl = api + a.path + '/send';
  page.on('request', r => {
    if (r.method() === 'POST' && r.url() === sendUrl) attempts.push(r.headers()['x-draft-revision']);
  });
  const count = async () => {
    const res = await request.get(mailpit + '/search', { params: { query: 'to:' + a.recipient } });
    expect(res.ok()).toBeTruthy();
    return ((await res.json()) as { messages: object[] }).messages.length;
  };
  await page.goto('/login');
  await login(page, a.email);
  await page.goto(a.path);
  await button(page, 'Send').click();
  const dialog = page.getByRole('dialog');
  const send = dialog.getByRole('button', { name: 'Send', exact: true });
  await expect(send).toBeEnabled();
  await dialog.locator('#send-subject').fill('Keep for manual review');
  const update = await request.put(api + a.path, {
    headers: { ...a.headers, 'X-Draft-Revision': a.draft.draftRevision },
    data: {
      customerId: a.customerId, currency: 'EUR', issueDate: '2026-12-18', dueDate: '2030-01-01',
      lineItems: [{ description: 'Corrected price', quantity: '1', unitPrice: '120' }],
    },
  });
  expect(update.status()).toBe(200);
  const rejected = page.waitForResponse(r => r.url() === sendUrl && r.request().method() === 'POST');
  await send.click();
  expect((await rejected).status()).toBe(409);
  await expect(dialog.getByRole('alert')).toContainText('Review');
  await expect(dialog.locator('#send-subject')).toHaveValue('Keep for manual review');
  await expect(send).toBeDisabled();
  expect(await count()).toBe(0);
  expect((await a.read()).status).toBe('DRAFT');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await login(second, b.email);
  await expect(button(page, 'Send')).toBeDisabled();
  await expect(button(page, 'Reload document')).toBeFocused();
  await button(page, 'Reload document').click();
  await expect(page.getByText('Corrected price')).toBeVisible();
  await button(page, 'Send').click();
  await send.click();
  await expect(dialog).toBeHidden();
  await expect.poll(count).toBe(1);
  expect((await a.read()).status).toBe('SENT');
  expect(attempts).toEqual(['0', '1']);
});

type Account = Awaited<ReturnType<typeof fixture>>;

async function edit(page: Page, account: Account) {
  await page.goto('/login');
  await login(page, account.email);
  await page.goto(account.path + '/edit');
  await expect(page.getByLabel('Unit price 1', { exact: true })).toBeVisible();
  return page.locator('#invoice-notes');
}

function latch() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { release, promise };
}

test('a delayed acknowledgement keeps later edits, blocks double submit and warns on Back', async ({ page, request }) => {
  const a = await fixture(request);
  const notes = await edit(page, a);
  const written = latch();
  const response = latch();
  const outdated = await a.read();
  const oldGet = latch();
  const oldReplied = latch();
  const revisions: string[] = [];
  await page.route(api + a.path, async route => {
    if (route.request().method() === 'GET' && revisions.length === 1) {
      const current = await route.fetch();
      await oldGet.promise;
      await route.fulfill({ response: current, json: { data: outdated } });
      oldReplied.release();
      return;
    }
    if (route.request().method() !== 'PUT') return route.continue();
    revisions.push(route.request().headers()['x-draft-revision']);
    const saved = await route.fetch();
    written.release();
    await response.promise;
    await route.fulfill({ response: saved });
  });
  await notes.fill('First');
  await button(page, 'Save draft').press('Enter');
  await written.promise;
  expect((await a.read()).draftRevision).toBe('1');
  await notes.fill('Keep typing');
  await page.locator('form').filter({ has: notes }).evaluate(form => {
    if (form instanceof HTMLFormElement) form.requestSubmit();
  });
  expect(revisions).toEqual(['0']);
  await button(page, 'Back').press('Enter');
  await expect(page.getByRole('dialog')).toContainText('may still reach');
  await page.keyboard.press('Escape');
  response.release();
  await expect(button(page, 'Save draft')).toBeEnabled();
  oldGet.release();
  await oldReplied.promise;
  await expect(notes).toHaveValue('Keep typing');
  await button(page, 'Cancel').press('Enter');
  await expect(page.getByRole('dialog')).toContainText('unsaved changes');
  await button(page, 'Keep editing').press('Enter');
  await button(page, 'Save draft').press('Enter');
  await expect(page).toHaveURL(web + a.path);
  await expect(page.getByText('Keep typing')).toBeVisible();
  expect(revisions).toEqual(['0', '1']);
});

test('a lost PUT response requires a read even when the committed note matches', async ({ page, request }) => {
  const a = await fixture(request);
  const notes = await edit(page, a);
  let writes = 0;
  let reads = 0;
  await page.route(api + a.path, async route => {
    if (route.request().method() === 'PUT') {
      writes++;
      expect((await route.fetch()).status()).toBe(200);
      return route.abort('failed');
    }
    if (route.request().method() === 'GET' && ++reads === 1) return route.abort('failed');
    await route.continue();
  });
  await notes.fill('Did the save arrive?');
  await button(page, 'Save draft').press('Enter');
  await expect(page.getByRole('alert')).toContainText('unconfirmed');
  await expect(button(page, 'Save draft')).toBeDisabled();
  await expect(notes).toHaveValue('Did the save arrive?');
  await button(page, 'Retry read').click();
  await button(page, 'Discard my edits and reload').click();
  await expect(notes).toHaveValue('Did the save arrive?');
  expect([writes, reads]).toEqual([1, 2]);
  expect((await a.read()).draftRevision).toBe('1');
});

test('a retired editor cannot follow its late PUT into a new account', async ({ page, request }) => {
  const a = await fixture(request);
  const b = await fixture(request);
  const notes = await edit(page, a);
  const accepted = latch();
  const response = latch();
  const finished = latch();
  let attempts = 0;
  await page.route(api + a.path, async route => {
    if (route.request().method() !== 'PUT') return route.continue();
    attempts++;
    const saved = await route.fetch();
    accepted.release();
    await response.promise;
    await route.fulfill({ response: saved });
    finished.release();
  });
  await notes.fill('Only account A can see this');
  await button(page, 'Save draft').click();
  await accepted.promise;
  await button(page, 'Sign out').click();
  await expect(page).toHaveURL(/\/login$/);
  await login(page, b.email);
  await page.getByRole('link', { name: 'Customers', exact: true }).click();
  await expect(page.getByText(b.customer)).toBeVisible();
  response.release();
  await finished.promise;
  await expect(page.getByText('Invoice updated.', { exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Invoices', exact: true }).click();
  await expect(page.getByText(b.customer)).toBeVisible();
  await expect(page.getByText(a.customer)).toHaveCount(0);
  expect(attempts).toBe(1);
  expect((await a.read()).draftRevision).toBe('1');
  expect((await b.read()).draftRevision).toBe('0');
});

test('an expired editor cannot reuse the second tab’s account for a pending PUT', async ({ context, page, request }) => {
  const a = await fixture(request);
  const b = await fixture(request);
  const second = await context.newPage();
  await second.goto('/login');
  await expect(second.getByLabel('Password', { exact: true })).toBeVisible();
  const notes = await edit(page, a);
  const waiting = latch();
  const reply = latch();
  let attempts = 0;
  await page.route(api + a.path, async route => {
    if (route.request().method() !== 'PUT') return route.continue();
    attempts++;
    waiting.release();
    await reply.promise;
    await route.fulfill({
      status: 401, json: {},
      headers: { 'Access-Control-Allow-Origin': web, 'Access-Control-Allow-Credentials': 'true' },
    });
  });
  await notes.fill('Retire account A');
  await button(page, 'Save draft').click();
  await waiting.promise;
  await login(second, b.email);
  reply.release();
  await expect(page).toHaveURL(/\/login$/);
  await expect(notes).toHaveCount(0);
  expect(attempts).toBe(1);
  expect((await a.read()).draftRevision).toBe('0');
  expect((await b.read()).draftRevision).toBe('0');
});

test('catalog suggestions keep line descriptions out of request URLs', async ({ page, request }) => {
  const a = await fixture(request);
  const text = 'SyntheticPrivateLine9281';
  await a.post('/products', { name: text + ' catalog', unitPrice: '72.00', taxRate: '10' });
  await edit(page, a);
  let leaked = false;
  let searches = 0;
  page.on('request', req => {
    if (decodeURIComponent(req.url()).includes(text)) leaked = true;
    if (req.method() === 'POST' && req.url() === api + '/products/suggestions') searches++;
  });
  const field = page.getByRole('combobox', { name: 'Description 1' });
  await field.fill(text);
  await expect(page.getByRole('option', { name: new RegExp(text) })).toBeVisible();
  await field.press('ArrowDown');
  await field.press('Enter');
  await expect(field).toHaveValue(text + ' catalog');
  await expect(page.getByLabel('Unit price 1', { exact: true })).toHaveValue(/^72(?:\.00?)?$/);
  expect(leaked).toBe(false);
  expect(searches).toBe(1);
});

test('a deleted customer keeps the text and version until another customer is selected', async ({ page, request }) => {
  const a = await fixture(request);
  const replacement = await a.post<{ id: string }>('/customers', { name: 'Replacement client' });
  const notes = await edit(page, a);
  await notes.fill('Preserve this note');
  expect((await request.delete(api + '/customers/' + a.customerId, { headers: a.headers })).status()).toBe(204);
  await button(page, 'Save draft').click();
  await expect(page.getByRole('alert')).toContainText('another customer');
  await expect(notes).toHaveValue('Preserve this note');
  await expect(button(page, 'Save draft')).toBeDisabled();
  await notes.fill('Preserve this note too');
  await expect(button(page, 'Save draft')).toBeDisabled();
  await page.locator('#invoice-customer').fill('Replacement');
  await page.getByRole('option', { name: /Replacement client/ }).click();
  await button(page, 'Save draft').click();
  await expect(page).toHaveURL(web + a.path);
  expect(await a.read()).toMatchObject({
    draftRevision: '1', customerId: replacement.id, notes: 'Preserve this note too',
  });
});

test('explicitly leaving an in-flight save retires its navigation and toast', async ({ page, request }) => {
  const a = await fixture(request);
  const notes = await edit(page, a);
  const waiting = latch();
  const proceed = latch();
  const finished = latch();
  await page.route(api + a.path, async route => {
    if (route.request().method() !== 'PUT') return route.continue();
    const saved = await route.fetch();
    waiting.release();
    await proceed.promise;
    await route.fulfill({ response: saved });
    finished.release();
  });
  await notes.fill('Leaving while the reply is in transit');
  await button(page, 'Save draft').click();
  await waiting.promise;
  await button(page, 'Back').click();
  await button(page, 'Leave and check later').press('Enter');
  await expect(page).toHaveURL(web + '/invoices');
  proceed.release();
  await finished.promise;
  await expect(page.getByText(a.customer)).toBeVisible();
  await expect(page.getByText('Invoice updated.', { exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(web + '/invoices');
  expect((await a.read()).draftRevision).toBe('1');
});

test('an offline save never becomes an automatic PUT after reconnect', async ({ context, page, request }) => {
  const a = await fixture(request);
  const notes = await edit(page, a);
  let writes = 0;
  page.on('request', r => { if (r.url() === api + a.path && r.method() === 'PUT') writes++; });
  await notes.fill('Offline');
  await context.setOffline(true);
  try {
    await button(page, 'Save draft').click();
    await expect(page.getByRole('alert')).toContainText('offline');
  } finally {
    await context.setOffline(false);
  }
  await button(page, 'Back').click();
  await button(page, 'Leave without saving').click();
  await expect(page).toHaveURL(web + '/invoices');
  await expect(page.getByText(a.customer)).toBeVisible();
  expect(writes).toBe(0);
  expect((await a.read()).draftRevision).toBe('0');
});

async function correct(request: APIRequestContext, a: Account, revision: string,
  description: string, notes?: string) {
  const response = await request.put(api + a.path, {
    headers: { ...a.headers, 'X-Draft-Revision': revision },
    data: {
      customerId: a.customerId, currency: 'EUR', issueDate: '2026-12-18', dueDate: '2030-01-01', notes,
      lineItems: [{ description, quantity: '2', taxRate: '19', unitPrice: '60.00' }],
    },
  });
  expect(response.status()).toBe(200);
}

test('apply preserves €142.80 without a write and a competing description restarts review', async ({ page, request }) => {
  const a = await fixture(request);
  const notes = await edit(page, a);
  const price = page.getByLabel('Unit price 1', { exact: true });
  const line = page.getByRole('combobox', { name: 'Description 1' });
  const headers: string[] = [];
  page.on('request', req => {
    if (req.url() === api + a.path && req.method() === 'PUT') headers.push(req.headers()['x-draft-revision']);
  });
  await notes.fill('Local delivery instructions');
  await correct(request, a, '0', 'Corrected');
  await button(page, 'Save draft').click();
  const openReview = button(page, 'Review changes');
  await openReview.press('Enter');
  const review = page.getByRole('dialog', { name: 'Compare draft versions' });
  const result = review.getByRole('status', { name: 'Selected result' });
  await expect(result).toContainText('€142.80 EUR');
  await page.keyboard.press('Escape');
  await expect(openReview).toBeFocused();
  await expect(price).toHaveValue(/^100(?:\.00?)?$/);
  await openReview.press('Enter');
  await button(page, 'Apply to form').click();
  await expect(price).toHaveValue(/^60(?:\.00?)?$/);
  await expect(notes).toHaveValue('Local delivery instructions');
  await expect(line).toHaveValue('Corrected');
  expect(headers).toEqual(['0']);
  expect(await a.read()).toMatchObject({ draftRevision: '1', notes: null, total: 142.8 });

  await line.fill('Local description');
  await correct(request, a, '1', 'Remote description');
  await button(page, 'Save draft').click();
  await openReview.click();
  const group = review.getByRole('group', { name: 'Customer, dates and line items' });
  await expect(group).toContainText('Both sides changed');
  await expect(group.getByRole('radio', { checked: true })).toHaveCount(0);
  await expect(button(page, 'Apply to form')).toBeDisabled();
  await group.getByRole('radio', { name: 'Latest' }).check();
  await expect(result).toContainText('€142.80 EUR');
  await button(page, 'Apply to form').click();
  await expect(line).toHaveValue('Remote description');
  await expect(notes).toHaveValue('Local delivery instructions');
  expect(headers).toEqual(['0', '1']);
  await button(page, 'Save draft').press('Enter');
  await expect(page).toHaveURL(web + a.path);
  expect(headers).toEqual(['0', '1', '2']);
  expect(await a.read()).toMatchObject({
    draftRevision: '3', total: 142.8, notes: 'Local delivery instructions',
    lineItems: [{ description: 'Remote description', quantity: 2, taxRate: 19, unitPrice: 60 }],
  });
});

test('leaving detail while refreshing a 401 never repeats Delete', async ({ page, request }) => {
  const a = await fixture(request);
  await page.goto('/login');
  await login(page, a.email);
  await page.goto(a.path);
  await expect(button(page, 'Delete')).toBeEnabled();

  const attempts: string[] = [];
  const refreshing = latch();
  const release = latch();
  await page.route(api + a.path, async route => {
    if (route.request().method() !== 'DELETE') return route.continue();
    attempts.push(route.request().headers()['x-draft-revision']);
    if (attempts.length > 1) return route.continue();
    await route.fulfill({
      status: 401, json: {},
      headers: { 'Access-Control-Allow-Origin': web, 'Access-Control-Allow-Credentials': 'true' },
    });
  });
  await page.route(api + '/auth/refresh', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch();
    refreshing.release();
    await release.promise;
    await route.fulfill({ response });
  });

  page.once('dialog', dialog => void dialog.accept());
  await button(page, 'Delete').click();
  await refreshing.promise;
  await button(page, 'Back').click();
  const link = page.getByRole('link', { name: a.draft.invoiceNumber, exact: true });
  await expect(link).toBeVisible();
  const renewed = page.waitForResponse(r => r.url() === api + '/auth/refresh' && r.request().method() === 'POST');
  release.release();
  const refreshResponse = await renewed;
  expect(refreshResponse.status()).toBe(200);
  await refreshResponse.finished();
  const read = page.waitForResponse(r => r.url() === api + a.path && r.request().method() === 'GET');
  await link.click();
  const detail = await read;
  expect(attempts).toEqual(['0']);
  expect(detail.status()).toBe(200);
  await expect(button(page, 'Delete')).toBeEnabled();
  expect(await a.read()).toMatchObject({ status: 'DRAFT', draftRevision: '0' });
});

test('equal totals still require choosing the currency and ordered signed lines together', async ({ page, request }) => {
  const a = await fixture(request);
  const base = {
    customerId: a.customerId, currency: 'EUR', issueDate: '2026-12-18', dueDate: '2030-01-01',
    lineItems: [
      { description: 'Design', quantity: '1', unitPrice: '110' },
      { description: 'Allowance', quantity: '1', unitPrice: '-10' },
    ],
  };
  const url = api + a.path;
  const replace = (revision: string, data: object) => request.put(url, {
    headers: { ...a.headers, 'X-Draft-Revision': revision }, data,
  });
  expect((await replace('0', base)).status()).toBe(200);
  const notes = await edit(page, a);
  await page.getByLabel('Unit price 1', { exact: true }).fill('120');
  await page.getByLabel('Unit price 2', { exact: true }).fill('-20');
  await notes.fill('Keep my delivery note');
  await expect(page.getByRole('status', { name: 'Total' })).toContainText('€100.00');
  const latest = [
    { description: 'Allowance', quantity: '1', unitPrice: '-10', taxRate: '0', discountPercent: '0' },
    { description: 'Design', quantity: '2', unitPrice: '50', taxRate: '10', discountPercent: '0' },
  ];
  expect((await replace('1', { ...base, currency: 'USD', lineItems: latest })).status()).toBe(200);

  await button(page, 'Save draft').click();
  await button(page, 'Review changes').click();
  const group = page.getByRole('group', { name: 'Customer, dates and line items' });
  await expect(group.getByRole('radio', { checked: true })).toHaveCount(0);
  await expect(button(page, 'Apply to form')).toBeDisabled();
  const selected = page.waitForResponse(r => r.url() === api + '/invoices/preview-totals' &&
    r.request().method() === 'POST' &&
    (r.request().postDataJSON() as { lineItems: typeof latest }).lineItems[0].description === 'Allowance');
  await group.getByRole('radio', { name: 'Latest' }).check();
  const preview = await selected;
  expect(preview.request().postDataJSON()).toEqual({ discountAmount: '0', lineItems: latest });
  expect(await preview.json()).toMatchObject({ data: { subtotal: '90.00', taxTotal: '10.00', total: '100.00' } });
  await expect(page.getByRole('status', { name: 'Selected result' })).toContainText('$100.00 USD');
  await button(page, 'Apply to form').click();
  await expect(page.locator('#invoice-currency')).toHaveValue('USD');
  await expect(notes).toHaveValue('Keep my delivery note');
  expect(await a.read()).toMatchObject({ draftRevision: '2' });

  const save = page.waitForRequest(r => r.method() === 'PUT' && r.url() === url);
  await button(page, 'Save draft').click();
  const write = await save;
  expect(write.headers()['x-draft-revision']).toBe('2');
  expect(write.postDataJSON()).toMatchObject({ currency: 'USD', notes: 'Keep my delivery note' });
  expect((write.postDataJSON() as { lineItems: typeof latest }).lineItems).toEqual(latest);
  await expect(page).toHaveURL(web + a.path);
  expect(await a.read()).toMatchObject({
    draftRevision: '3', currency: 'USD', total: 100, taxTotal: 10,
    lineItems: [{ description: 'Allowance', unitPrice: -10 }, { description: 'Design', unitPrice: 50 }],
  });
});
