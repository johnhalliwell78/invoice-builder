import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { api, balance, button, fixture, login, mailpit, scan, web, type Invoice } from './fixtures.ts';

type Account = Awaited<ReturnType<typeof fixture>>;

function body(account: Account, price: string, description: string, notes?: string) {
  return {
    customerId: account.customerId, currency: 'EUR', issueDate: '2026-12-18', dueDate: '2030-01-01',
    lineItems: [{ description, quantity: '1', unitPrice: price }], notes,
  };
}

async function replace(request: APIRequestContext, account: Account, doc: Invoice,
  price: string, description: string, notes?: string) {
  const update = await request.put(api + '/invoices/' + doc.id, {
    headers: { ...account.headers, 'X-Draft-Revision': doc.draftRevision },
    data: body(account, price, description, notes),
  });
  expect(update.status()).toBe(200);
  return ((await update.json()) as { data: Invoice }).data;
}

async function visit(page: Page, account: Account, path: string) {
  await page.goto('/login');
  await login(page, account.email);
  await page.goto(path);
}

test('independent issuer sessions resolve €119 to €142.80, send once and isolate the recipient', async ({
  page, browser, request,
}) => {
  const account = await fixture(request);
  const foreign = await fixture(request);
  const doc = await account.post<Invoice>('/invoices', {
    ...body(account, '50', 'Design'),
    lineItems: [{ description: 'Design', quantity: '2', unitPrice: '50.00', taxRate: '19' }],
  });
  const path = '/invoices/' + doc.id;
  const secondContext = await browser.newContext({ baseURL: web });
  const recipientContext = await browser.newContext({ baseURL: web });
  const second = await secondContext.newPage();
  const recipient = await recipientContext.newPage();
  try {
    await Promise.all([visit(page, account, path + '/edit'), visit(second, account, path + '/edit')]);
    for (const editor of [page, second]) {
      await expect(editor.getByRole('status', { name: 'Total' })).toContainText('€119.00');
    }
    await second.locator('#invoice-notes').fill('Deliver on Monday');
    await page.getByLabel('Unit price 1').fill('60.00');
    await button(page, 'Save draft').click();
    await expect(page).toHaveURL(web + path);
    const crossTenant = await request.put(api + path, {
      headers: { ...foreign.headers, 'X-Draft-Revision': '1' }, data: body(foreign, '1', 'Foreign'),
    });
    expect(crossTenant.status()).toBe(404);
    await button(second, 'Save draft').click();
    await button(second, 'Review changes').press('Enter');
    await expect(second.getByRole('status', { name: 'Selected result' })).toContainText('€142.80 EUR');
    await button(second, 'Apply to form').press('Enter');
    await expect(second.locator('#invoice-notes')).toHaveValue('Deliver on Monday');
    await button(second, 'Save draft').press('Enter');
    await expect(second).toHaveURL(web + path);
    await button(second, 'Send').click();
    const dialog = second.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(dialog).toBeHidden();
    const saved = await request.get(api + path, { headers: account.headers });
    const { data } = await saved.json() as { data: Invoice };
    expect(data).toMatchObject({ status: 'SENT', draftRevision: '2', amountDue: '142.80', notes: 'Deliver on Monday' });
    await expect.poll(async () => {
      const result = await request.get(mailpit + '/search', { params: { query: 'to:' + account.recipient } });
      return ((await result.json()) as { messages: object[] }).messages.length;
    }).toBe(1);

    let privateTraffic = false;
    recipient.on('request', req => {
      if (req.headers().authorization || req.url().includes('/auth/') || req.url().includes('/api/v1/invoices')) {
        privateTraffic = true;
      }
    });
    const read = recipient.waitForResponse(r => r.url().includes('/api/v1/public/invoices/'));
    await recipient.goto('/i/' + data.publicToken);
    expect(await (await read).text()).not.toContain('draftRevision');
    await expect(balance(recipient)).toHaveText('€142.80');
    await scan(recipient);
    expect(privateTraffic).toBe(false);
  } finally {
    await secondContext.close();
    await recipientContext.close();
  }
});

test('a stale Delete needs a second confirmation after checking the new draft', async ({ page, request }) => {
  const a = await fixture(request);
  await visit(page, a, a.path);
  await expect(button(page, 'Delete')).toBeVisible();
  await replace(request, a, a.draft, '95', 'New price');
  for (const [expected, revision] of [[409, '0'], [204, '1']] as const) {
    const removed = page.waitForResponse(r => r.url() === api + a.path && r.request().method() === 'DELETE');
    page.once('dialog', dialog => void dialog.accept());
    await button(page, 'Delete').click();
    const response = await removed;
    expect(response.status()).toBe(expected);
    expect(response.request().headers()['x-draft-revision']).toBe(revision);
    if (expected === 409) {
      expect(await a.read()).toMatchObject({ status: 'DRAFT', draftRevision: '1' });
      await expect(button(page, 'Delete')).toBeDisabled();
      await button(page, 'Reload document').click();
      await expect(page.getByText('New price')).toBeVisible();
    }
  }
  await expect(page).toHaveURL(web + '/invoices');
});

test('a stale credit cannot reduce debt and the reviewed note applies only once', async ({ page, request }) => {
  const a = await fixture(request);
  await a.post(a.path + '/send', { skipEmail: true }, a.draft.draftRevision);
  const note = await a.post<Invoice>(a.path + '/credit-note', {});
  const path = '/credit-notes/' + note.id;
  await visit(page, a, path);
  const issue = button(page, 'Issue credit note');
  await expect(issue).toBeEnabled();
  const changed = await replace(request, a, note, '20', 'Approved reduction');
  const url = api + '/invoices/' + note.id + '/issue-credit-note';
  const stale = page.waitForResponse(r => r.url() === url && r.request().method() === 'POST');
  await issue.click();
  expect((await stale).status()).toBe(409);
  expect((await a.read()).amountDue).toBe('100.00');
  await expect(issue).toBeDisabled();
  await button(page, 'Reload document').click();
  await expect(page.getByText('Approved reduction')).toBeVisible();
  await button(page, 'Edit').click();
  await page.locator('#invoice-notes').fill('Local credit note');
  await replace(request, a, changed, '25', 'Second reduction');
  await button(page, 'Save draft').click();
  await button(page, 'Review changes').click();
  await expect(page.getByRole('dialog')).toContainText('Credit notes keep their source');
  await button(page, 'Apply to form').click();
  await expect(page.getByLabel('Currency')).toBeDisabled();
  await expect(page.locator('#invoice-customer')).toHaveAttribute('readonly', '');
  await expect(page.getByLabel('Unit price 1')).toHaveValue(/^25(?:\.00?)?$/);
  await button(page, 'Save draft').click();
  await expect(page).toHaveURL(web + path);
  const accepted = page.waitForResponse(r => r.url() === url && r.request().method() === 'POST');
  await issue.click();
  const response = await accepted;
  expect(response.status()).toBe(200);
  expect(response.request().headers()['x-draft-revision']).toBe('3');
  expect((await a.read()).amountDue).toBe('75.00');
  await expect(issue).toHaveCount(0);
});

test('estimate conflict uses the saved description and explicit Send', async ({ page, request }) => {
  const a = await fixture(request);
  const estimate = await a.post<Invoice>('/invoices', { ...body(a, '100', 'Estimate'), docType: 'ESTIMATE' });
  const path = '/estimates/' + estimate.id;
  await visit(page, a, path + '/edit');
  await page.locator('#invoice-terms').fill('Valid for 30 days');
  await replace(request, a, estimate, '100', 'Same price with new scope');
  await button(page, 'Save draft').click();
  await button(page, 'Review changes').click();
  await expect(page.getByRole('dialog')).toContainText('Same price with new scope');
  await button(page, 'Apply to form').click();
  await button(page, 'Save draft').click();
  await expect(page).toHaveURL(web + path);
  await expect(page.getByText('Valid for 30 days')).toBeVisible();
  await button(page, 'Send').click();
  const send = page.waitForResponse(r => r.url().endsWith('/' + estimate.id + '/send') && r.request().method() === 'POST');
  await page.getByRole('dialog').getByRole('button', { name: 'Send', exact: true }).click();
  const result = await send;
  expect(result.status()).toBe(200);
  expect(result.request().headers()['x-draft-revision']).toBe('2');
});

for (const action of ['send', 'delete'] as const) {
  test('dirty draft becomes unavailable after another session chooses ' + action, async ({ page, request }) => {
    const a = await fixture(request);
    await visit(page, a, a.path + '/edit');
    const notes = page.locator('#invoice-notes');
    await notes.fill('In progress');
    if (action === 'send') await a.post(a.path + '/send', { skipEmail: true }, a.draft.draftRevision);
    else expect((await request.delete(api + a.path, {
      headers: { ...a.headers, 'X-Draft-Revision': a.draft.draftRevision },
    })).status()).toBe(204);
    await button(page, 'Save draft').click();
    const alert = page.getByRole('alert');
    if (action === 'send') {
      await expect(alert).toContainText('no longer editable');
      await expect(notes).toHaveValue('In progress');
      await expect(notes).toBeDisabled();
      await expect(button(page, 'Save draft')).toBeDisabled();
    } else {
      await expect(alert).toContainText('unavailable');
      await expect(notes).toHaveCount(0);
      await expect(button(page, 'Save draft')).toHaveCount(0);
    }
  });
}

const translations = [
  ['en', 'Save draft', 'Review changes', 'This draft has changed', 'Compare draft versions',
    'Close', 'Back', 'Mine', 'Latest', 'Apply to form'],
  ['de', 'Entwurf speichern', 'Änderungen prüfen', 'Dieser Entwurf wurde geändert', 'Entwurfsversionen vergleichen',
    'Schließen', 'Zurück', 'Meine Version', 'Aktuelle Version', 'Ins Formular übernehmen'],
  ['fr', 'Enregistrer le brouillon', 'Comparer les versions', 'Ce brouillon a changé', 'Comparer les brouillons',
    'Fermer', 'Retour', 'Ma version', 'Dernière version', 'Appliquer au formulaire'],
] as const;

for (const [locale, save, compare, changed, title, close, back, mine, latest, apply] of translations) {
  test('keyboard-only draft review and responsive accessibility in ' + locale, async ({ page, request }) => {
    const a = await fixture(request);
    await page.goto('/login');
    await login(page, a.email);
    await page.evaluate(lang => localStorage.setItem('ib_locale', lang), locale);
    await page.goto(a.path + '/edit');
    const line = page.locator('input[name="lineItems.0.description"]');
    const local = 'Local scope';
    const remote = 'Remote scope ' + 'X'.repeat(100);
    await line.fill(local);
    await page.locator('#invoice-notes').fill('Local note');
    await replace(request, a, a.draft, '119', remote, 'Remote note');
    await button(page, save).press('Enter');
    await expect(page.getByRole('alert')).toContainText(changed);
    const review = button(page, compare);
    const dialog = page.getByRole('dialog', { name: title });
    for (const width of [390, 1360]) {
      await page.setViewportSize({ width, height: 880 });
      await expect(review).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await scan(page);
      await review.press('Enter');
      const first = dialog.getByRole('button', { name: close });
      await expect(first).toBeFocused();
      await expect(button(page, apply)).toBeDisabled();
      await page.keyboard.press('Shift+Tab');
      await expect(dialog.getByRole('button', { name: back })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(first).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(dialog.getByRole('radio', { name: mine }).first()).toBeFocused();
      await page.keyboard.press('ArrowRight');
      await expect(dialog.getByRole('radio', { name: latest }).first()).toBeChecked();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Space');
      await expect(dialog.getByRole('radio', { name: mine }).last()).toBeChecked();
      await expect(button(page, apply)).toBeEnabled();
      await expect(dialog.getByRole('status')).toContainText('119');
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await scan(page);
      if (width === 390) {
        await page.keyboard.press('Escape');
        await expect(review).toBeFocused();
        await expect(line).toHaveValue(local);
      } else {
        await page.keyboard.press('Tab');
        await page.keyboard.press('Tab');
        await expect(button(page, apply)).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(line).toHaveValue(remote);
        await expect(page.locator('#invoice-notes')).toHaveValue('Local note');
        await expect(page.getByRole('status').filter({ hasText: /applied|übernommen|appliqués/i })).toBeFocused();
      }
    }
    expect((await a.read()).draftRevision).toBe('1');
  });
}

test('a confirmed Send closes while the following GET is still pending', async ({ page, request }) => {
  const a = await fixture(request);
  await visit(page, a, a.path);
  await button(page, 'Send').click();
  const dialog = page.getByRole('dialog');
  const submit = dialog.getByRole('button', { name: 'Send', exact: true });
  await expect(submit).toBeEnabled();
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  let held = false;
  let deliveries = 0;
  page.on('request', req => {
    if (req.method() === 'POST' && req.url() === api + a.path + '/send') deliveries++;
  });
  await page.route(api + a.path, async route => {
    if (route.request().method() !== 'GET') return route.continue();
    held = true;
    await blocked;
    await route.continue();
  });
  try {
    await submit.click();
    await expect.poll(() => held).toBe(true);
    await expect(dialog).toBeHidden({ timeout: 3000 });
    await expect(button(page, 'Send')).toHaveCount(0);
    expect((await a.read()).status).toBe('SENT');
    expect(deliveries).toBe(1);
  } finally {
    release();
  }
});
