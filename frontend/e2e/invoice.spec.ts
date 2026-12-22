import { expect, test } from '@playwright/test';
import { api, balance, button, fixture, login, mailpit, scan, web, type Invoice } from './fixtures';

test('smoke: fresh detail, keyboard send, Mailpit PDF and isolated recipient', async ({
  page,
  request,
  browser,
}) => {
  const data = await fixture(request);
  await page.goto(data.path);
  await login(page, data.email);
  await expect(page.getByText(data.description, { exact: true })).toBeVisible();
  const send = button(page, 'Send');
  await send.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: 'Send', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(send).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog.locator('#send-recipient')).toHaveValue(data.recipient);
  await scan(page);
  await dialog.getByRole('button', { name: 'Send', exact: true }).press('Enter');
  await expect(dialog).toBeHidden();
  await expect(balance(page)).toHaveText('€100.00');
  await scan(page);
  const invoice = await data.read();
  expect(invoice.publicToken).toBeTruthy();
  await expect
    .poll(async () => {
      const res = await request.get(mailpit + '/search', {
        params: { query: 'to:' + data.recipient },
      });
      const { messages } = (await res.json()) as { messages: Array<{ ID: string }> };
      if (messages.length !== 1) return false;
      const raw = await request.get(mailpit + '/message/' + messages[0].ID + '/raw');
      return (await raw.text()).includes('application/pdf');
    })
    .toBeTruthy();
  const context = await browser.newContext();
  try {
    const recipient = await context.newPage();
    const privateCalls: string[] = [];
    recipient.on('request', (req) => {
      if (req.headers().authorization || req.url().includes('/auth/'))
        privateCalls.push(req.method());
    });
    await recipient.goto(web + '/i/' + invoice.publicToken);
    await expect(balance(recipient)).toHaveText('€100.00');
    await expect(recipient.getByText(data.description)).toBeVisible();
    await scan(recipient);
    await recipient.setViewportSize({ width: 390, height: 844 });
    const item = recipient.locator('tbody tr').filter({ hasText: data.description });
    await expect(item.getByText('Unit price', { exact: true })).toBeVisible();
    expect(await recipient.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await scan(recipient);
    expect(privateCalls).toEqual([]);
  } finally {
    await context.close();
  }
});

test('account change: same tab, no old rows or late 401 replay after logout', async ({
  page,
  request,
}) => {
  const a = await fixture(request);
  const b = await fixture(request);
  const forbidden = await request.get(api + a.path, { headers: b.headers });
  expect([403, 404]).toContain(forbidden.status());
  await page.goto('/login');
  await login(page, a.email);
  await page.getByRole('link', { name: 'Customers', exact: true }).click();
  await expect(page.getByText(a.customer)).toBeVisible();
  await button(page, 'Sign out').click();
  await expect(page).toHaveURL(/\/login$/);
  await page.evaluate((name) => {
    const sentinel = document.createElement('meta');
    sentinel.name = 'account-switch';
    document.head.append(sentinel);
    new MutationObserver((records) => {
      for (const record of records) {
        if (
          Array.from(record.addedNodes).some((n) => n.textContent?.includes(name)) ||
          (record.type === 'characterData' && record.target.textContent?.includes(name))
        ) {
          sentinel.content = 'leaked';
        }
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  }, a.customer);
  await login(page, b.email);
  await page.getByRole('link', { name: 'Customers', exact: true }).click();
  await expect(page.getByText(b.customer)).toBeVisible();
  await expect(page.getByText(a.customer)).toHaveCount(0);
  expect(await page.locator('meta[name="account-switch"]').getAttribute('content')).toBeNull();
  let refreshes = 0;
  await page.route('**/api/v1/auth/refresh', async (route) => {
    refreshes++;
    await route.fulfill({ status: 401, json: {} });
  });
  await page.route('**/api/v1/products*', (route) => route.fulfill({ status: 401, json: {} }));
  await page.getByRole('link', { name: 'Products', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(refreshes).toBe(1);
});

for (const creditFirst of [true, false]) {
  test(`settlement: ${creditFirst ? 'credit then cash' : 'cash then credit'} and partial refund`, async ({
    page,
    request,
    browser,
  }) => {
    const data = await fixture(request);
    const sent = await data.post<Invoice>(data.path + '/send', { skipEmail: true }, data.draft.draftRevision);
    await page.goto(data.path);
    await login(page, data.email);
    await expect(balance(page)).toHaveText('€100.00');

    async function credit() {
      await button(page, 'Credit note').click();
      await expect(button(page, 'Send')).toHaveCount(0);
      await button(page, 'Edit').click();
      await expect(page.getByLabel('Currency')).toBeDisabled();
      await page.getByLabel('Unit price 1').fill('20.00');
      await expect(page.getByRole('status', { name: 'Total' })).toContainText('€20.00');
      if (creditFirst) await scan(page);
      await button(page, 'Save draft').click();
      await button(page, 'Issue credit note').click();
      await expect(button(page, 'Issue credit note')).toHaveCount(0);
      await page.getByRole('link', { name: 'Invoices', exact: true }).click();
      const row = page.getByRole('row').filter({ hasText: sent.invoiceNumber });
      await expect(row).toContainText(creditFirst ? '€80.00' : '€0.00');
      await row.getByText(sent.invoiceNumber, { exact: true }).click();
      await expect(balance(page)).toHaveText(creditFirst ? '€80.00' : '€0.00');
    }

    async function pay() {
      await button(page, 'Record payment').click();
      const dialog = page.getByRole('dialog');
      const input = dialog.getByLabel('Amount', { exact: true });
      await expect(input).toHaveValue(creditFirst ? '80.00' : '100.00');
      if (!creditFirst) await input.fill('80.00');
      if (creditFirst) await scan(page);
      await dialog.getByRole('button', { name: 'Record payment' }).press('Enter');
      await expect(dialog).toBeHidden();
      await expect(balance(page)).toHaveText(creditFirst ? '€0.00' : '€20.00');
    }

    if (creditFirst) {
      await credit();
      await pay();
    } else {
      await pay();
      await credit();
    }
    expect(await data.read()).toMatchObject({
      status: 'PAID',
      creditedAmount: '20.00',
      amountDue: '0.00',
      overpayment: '0.00',
    });
    await expect(button(page, 'Record payment')).toHaveCount(0);
    const recipient = await browser.newPage();
    try {
      await recipient.goto(web + '/i/' + sent.publicToken);
      await expect(balance(recipient)).toHaveText('€0.00');
      await button(page, 'Refund').click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('Amount', { exact: true }).fill('30.00');
      await dialog.getByRole('button', { name: 'Record refund' }).click();
      await expect(balance(page)).toHaveText('€30.00');
      await recipient.reload();
      await expect(balance(recipient)).toHaveText('€30.00');
    } finally {
      await recipient.close();
    }
  });
}

test('two tabs: signing out the older account preserves the newer refresh cookie', async ({
  page,
  context,
  request,
}) => {
  const a = await fixture(request);
  const b = await fixture(request);
  // Open both anonymous login forms before either tab owns the shared cookie.
  const other = await context.newPage();
  await Promise.all([page.goto('/login'), other.goto('/login')]);
  await expect(other.getByLabel('Password', { exact: true })).toBeVisible();
  await login(page, a.email);
  await login(other, b.email);
  const logout = page.waitForResponse((res) =>
    res.url() === api + '/auth/logout' && res.request().method() === 'POST',
  );
  await button(page, 'Sign out').click();
  expect((await logout).status()).toBe(401);
  await expect(page).toHaveURL(/\/login$/);
  await other.goto('/customers');
  await expect(other.getByText(b.customer)).toBeVisible();
  await expect(other.getByText(a.customer)).toHaveCount(0);
});

test('performance: navigation to visible recipient balance, five cold browser contexts', async ({
  request,
  browser,
}) => {
  const data = await fixture(request);
  const invoice = await data.post<Invoice>(data.path + '/send', { skipEmail: true }, data.draft.draftRevision);
  const url = web + '/i/' + invoice.publicToken;
  // Make the first-view write and lazy route warm-up identical for every measured run.
  const warm = await browser.newPage();
  await warm.goto(url);
  await expect(balance(warm)).toHaveText('€100.00');
  await warm.close();
  const samples: number[] = [];
  for (let i = 0; i < 5; i++) {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
      locale: 'en-US',
      timezoneId: 'UTC',
    });
    try {
      await page.addInitScript(() => {
        function sample() {
          const due = Array.from(document.querySelectorAll('dt')).find(
            (term) => term.textContent === 'Outstanding balance',
          )?.nextElementSibling;
          if (
            due?.textContent === '€100.00' &&
            due.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
            due.getBoundingClientRect().height > 0 &&
            due.getBoundingClientRect().width > 0
          ) {
            performance.mark('balance-rendered');
          } else requestAnimationFrame(sample);
        }
        requestAnimationFrame(sample);
      });
      await page.goto(url);
      await expect(balance(page)).toHaveText('€100.00');
      await page.waitForFunction(() => performance.getEntriesByName('balance-rendered').length > 0);
      samples.push(
        await page.evaluate(() =>
          Math.round(performance.getEntriesByName('balance-rendered')[0].startTime),
        ),
      );
    } finally {
      await page.close();
    }
  }
  const median = [...samples].sort((a, b) => a - b)[2];
  console.log(
    'Navigation to rendered balance (ms)',
    samples,
    'median',
    median,
    'Chromium',
    browser.version(),
  );
  // Three times the initial local median, rounded up for shared CI runners.
  expect(median).toBeLessThanOrEqual(1200);
});
