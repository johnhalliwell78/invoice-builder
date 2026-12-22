import { expect, test, type Page } from '@playwright/test';
import { balance, button, fixture, login, scan, seed } from './fixtures';

function card(page: Page, label: string) {
  return page
    .locator('dl div')
    .filter({ has: page.getByText(label, { exact: true }) })
    .locator('dd');
}

async function visit(page: Page, email: string) {
  await page.goto('/receivables?currency=EUR');
  await login(page, email);
  await expect(page.getByRole('heading', { name: 'Receivables', exact: true })).toBeVisible();
  await expect(card(page, 'Open')).toHaveText('€90.00');
}

test('receivables: settle and reopen the original age bucket without mixing currencies', async ({
  page,
  request,
}) => {
  const a = await seed(request);
  await visit(page, a.email);
  await expect(card(page, 'Past due')).toHaveText('€50.00');
  await expect(card(page, 'Due today or later')).toHaveText('€40.00');
  await button(page, '31–60').press('Enter');
  await expect(page).toHaveURL(/bucket=D31_60/);
  await page.reload();
  const link = page.getByRole('link', { name: a.invoice.invoiceNumber, exact: true });
  await expect(link).toBeVisible();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await scan(page);
  const details = button(page, 'Details for ' + a.invoice.invoiceNumber);
  await details.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('€50.00');
  await scan(page);
  await page.keyboard.press('Escape');
  await expect(details).toBeFocused();
  await link.click();
  await button(page, 'Record payment').click();
  await expect(dialog.getByLabel('Amount', { exact: true })).toHaveValue('50.00');
  await dialog.getByRole('button', { name: 'Record payment' }).press('Enter');
  await expect(balance(page)).toHaveText('€0.00');
  await page.goBack();
  await expect(card(page, 'Open')).toHaveText('€40.00');
  await expect(card(page, 'Past due')).toHaveText('€0.00');
  await expect(link).toHaveCount(0);
  await page.goForward();
  const receipt = page
    .locator('span')
    .filter({ has: page.getByText('€50.00', { exact: true }) })
    .filter({ has: button(page, 'Refund') });
  await receipt.getByRole('button', { name: 'Refund' }).click();
  await dialog.getByLabel('Amount', { exact: true }).fill('30.00');
  await dialog.getByRole('button', { name: 'Record refund' }).click();
  await expect(balance(page)).toHaveText('€30.00');
  await page.goBack();
  await expect(link).toBeVisible();
  await expect(card(page, 'Open')).toHaveText('€70.00');
  await expect(card(page, 'Past due')).toHaveText('€30.00');
  await page.getByRole('combobox', { name: 'Currency', exact: true }).selectOption('USD');
  await expect(card(page, 'Open')).toHaveText('$70.00');
  await expect(link).toHaveCount(0);
  await button(page, '1–30').click();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
  const dashboardLink = page.locator('a[href*="receivables"][href*="EUR"][href*="PAST_DUE"]');
  await expect(dashboardLink).toContainText('€30.00');
  await dashboardLink.click();
  await expect(card(page, 'Past due')).toHaveText('€30.00');
});

test('receivables: calendar date, responsive layout and retry', async ({ browser, request }) => {
  const { email, due } = await seed(request);
  const context = await browser.newContext({ locale: 'en-US', timezoneId: 'America/Los_Angeles' });
  const page = await context.newPage();
  try {
    await visit(page, email);
    await page.setViewportSize({ width: 390, height: 844 });
    const date = page.locator(`time[datetime="${due}"]`);
    const expected = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      month: 'short',
      year: 'numeric',
      day: 'numeric',
    }).format(new Date(due));
    await expect(date).toHaveText(expected);
    await expect(page.locator('tbody tr')).toHaveCount(2);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await scan(page);
    const open = page.getByRole('button', { name: /^Details for/ }).first();
    await open.press('Enter');
    await expect(page.getByRole('dialog')).toContainText('€50.00');
    await scan(page);
    await page.keyboard.press('Escape');
    await expect(open).toBeFocused();
    await page.route('**/api/v1/receivables*', (route) => route.fulfill({ status: 503 }), {
      times: 1,
    });
    await button(page, 'Refresh').click();
    await button(page, 'Retry').click();
    await expect(card(page, 'Open')).toHaveText('€90.00');
  } finally {
    await context.close();
  }
});

test('receivables: an old session cannot populate a new account while refresh is pending', async ({
  page,
  request,
}) => {
  const a = await seed(request);
  const b = await fixture(request);
  await visit(page, a.email);
  await expect(page.getByText(a.customer, { exact: true }).first()).toBeVisible();
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const pending = new Promise<void>((resolve) => {
    started = resolve;
  });
  let finished!: () => void;
  const completed = new Promise<void>((resolve) => {
    finished = resolve;
  });
  await page.route(
    '**/api/v1/receivables*',
    async (route) => {
      const response = await route.fetch();
      started();
      await ready;
      await route.fulfill({ response });
      finished();
    },
    { times: 1 },
  );
  await button(page, 'Refresh').click();
  await pending;
  try {
    await button(page, 'Sign out').click();
    await expect(page).toHaveURL(/\/login$/);
    await page.evaluate((name) => {
      const watch = new MutationObserver((records) => {
        if (
          records.some((r) =>
            [...r.addedNodes, r.target].some((n) => n.textContent?.includes(name)),
          )
        ) {
          document.body.dataset.leaked = 'true';
        }
      });
      watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    }, a.customer);
    await login(page, b.email);
    await page.getByRole('link', { name: 'Receivables', exact: true }).click();
  } finally {
    release();
  }
  await completed;
  await expect(card(page, 'Open')).toHaveText('€0.00');
  await expect(page.locator('tbody tr')).toHaveCount(0);
  await expect(page.locator('body')).not.toHaveAttribute('data-leaked', 'true');
});

test('receivables: bookmarked currency and aging filters survive sign-in', async ({
  page,
  request,
}) => {
  const account = await seed(request);
  const path = '/receivables?currency=USD&bucket=D1_30&sort=NEWEST';
  await page.goto(path);
  await login(page, account.email);
  await expect(page).toHaveURL(path);
  await expect(card(page, 'Open')).toHaveText('$70.00');
  await expect(button(page, '1–30')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('tbody tr')).toHaveCount(1);
});

test('receivables: revisit detail and history after updates outside the open tab', async ({
  page,
  request,
}) => {
  const account = await seed(request);
  await visit(page, account.email);
  const number = account.invoice.invoiceNumber;
  const link = page.getByRole('link', { name: number, exact: true });
  await link.click();
  await expect(balance(page)).toHaveText('€50.00');
  await page.goBack();
  await button(page, 'Details for ' + number).click();
  const panel = page.getByRole('dialog');
  await expect(panel).toContainText('No reminders sent.');
  await account.post(account.path + '/resend', {});
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(panel).toContainText('Manual resend');
  await account.post(account.path + '/payments', { amount: '10.00', method: 'CASH' });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(panel).toContainText('€40.00');
  await expect(card(page, 'Past due')).toHaveText('€40.00');
  await page.keyboard.press('Escape');
  await link.click();
  await expect(balance(page)).toHaveText('€40.00');
  await expect(button(page, 'Refund')).toHaveCount(2);
  await button(page, 'Record payment').click();
  await expect(panel.getByLabel('Amount', { exact: true })).toHaveValue('40.00');
});
