import { expect, test, type Page } from '@playwright/test';
import { button, fixture, login, scan } from './fixtures';
import { cashFixture, path, openCash, selectFile } from './cashFixture';

test.use({ timezoneId: 'America/Los_Angeles' });

test('cash activity follows UTC calendar dates and opens a paid invoice', async ({
  page,
  request,
}) => {
  const a = await cashFixture(request, false);
  await page.goto('/reports');
  await login(page, a.email);
  await page.getByRole('link', { name: 'Cash activity' }).click();
  await expect(page).toHaveURL(new RegExp(path + '$'));
  await expect(page.getByLabel('From', { exact: true })).toHaveValue(a.today.slice(0, 8) + '01');
  await expect(page.getByLabel('To', { exact: true })).toHaveValue(a.today);
  const movements = page.getByRole('table', { name: 'Cash movements' });
  await expect(movements.locator('time')).toHaveAttribute('datetime', a.today);
  await expect(movements).toContainText('€100.00');
  await movements.getByRole('link', { name: a.numbers[0] }).click();
  await expect(page).toHaveURL(new RegExp(a.path + '$'));
  await expect(page.getByText('Paid', { exact: true }).first()).toBeVisible();
});

const endpoint = '/api/v1' + path;
const rows = (page: Page) => page.getByRole('table', { name: 'Statement rows' });
const region = (page: Page) => page.getByRole('region', { name: 'Bank transfer review' });

function watch(page: Page, marker: string) {
  let reads = 0,
    writes = 0,
    leaks = 0;
  function check(value: string) {
    if (value.includes(marker)) leaks++;
  }
  page.context().on('request', (r) => {
    check(r.url());
    check(r.postData() ?? '');
    check(JSON.stringify(r.headers()));
    if (r.method() === 'GET' && new URL(r.url()).pathname === endpoint) reads++;
    if (
      !['GET', 'HEAD', 'OPTIONS'].includes(r.method()) &&
      r.url().includes('/api/v1/') &&
      !r.url().includes('/auth/')
    )
      writes++;
  });
  page.on('websocket', (socket) => {
    socket.on('framesent', (e) => check(e.payload.toString()));
    socket.on('framereceived', (e) => check(e.payload.toString()));
  });
  page.on('console', (e) => check(e.text()));
  page.on('pageerror', (e) => check(e.message));
  return {
    reads: () => reads,
    async verify() {
      expect(
        await page.evaluate(async (m) => {
          const stored = [
            location.href,
            document.cookie,
            JSON.stringify(localStorage),
            JSON.stringify(sessionStorage),
          ];
          stored.push(...(await caches.keys()));
          for (const key of await caches.keys()) {
            for (const req of await (await caches.open(key)).keys()) stored.push(req.url);
          }
          const databases = await indexedDB.databases();
          return stored.some((v) => v.includes(m)) || databases.length > 0;
        }, marker),
      ).toBe(false);
      expect(leaks).toBe(0);
      expect(writes).toBe(0);
    },
  };
}

test('cash activity review classifies every line locally and rematches on focus after a reversal', async ({
  page,
  request,
}) => {
  const marker = 'PRIVATE-STATEMENT-';
  const monitor = watch(page, marker);
  const a = await cashFixture(request);
  await openCash(page, a.email);
  const before = monitor.reads();
  await selectFile(page, a.csv.replace('T6', marker + 'T6'), marker + 'account.csv');
  await button(page, 'Compare').press('Enter');
  const table = rows(page);
  await expect(table.locator('tbody tr')).toHaveCount(9);
  for (const [name, n] of Object.entries({
    Candidate: 2,
    Ambiguous: 1,
    'Duplicate ID': 2,
    'Reversal to review': 1,
    Unmatched: 2,
    Excluded: 1,
  })) {
    await expect(table.getByText(name, { exact: true })).toHaveCount(n);
  }
  await expect(table.getByRole('link', { name: a.numbers[0] })).toHaveAttribute('href', a.path);
  await expect(table).toContainText(marker);
  await page.getByLabel('Review status').selectOption('AMBIGUOUS');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table).toContainText('T2');
  expect(monitor.reads() - before).toBe(1);
  await monitor.verify();

  // A second client records a reversal outside the current browser's query cache.
  await a.reverseFirst();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(table.getByText('Reversal to review', { exact: true })).toHaveCount(2);
  expect(monitor.reads() - before).toBe(2);
  await page.route(
    '**' + endpoint + '*',
    (route) => route.fulfill({ status: 422, json: { code: 'ACTIVITY_DATA_INCONSISTENT' } }),
    { times: 1 },
  );
  await button(page, 'Refresh').click();
  await expect(page.getByRole('alert')).toContainText('inconsistent');
  await expect(region(page)).toHaveCount(0);
  await button(page, 'Refresh').click();
  await expect(page.getByLabel('Statement CSV')).toHaveValue('');
  await expect(table).toHaveCount(0);
  await monitor.verify();
});

test('cash activity review discards a delayed report across sign-out', async ({
  page,
  request,
}) => {
  const a = await cashFixture(request, false);
  const b = await fixture(request);
  const marker = 'SYNTHETIC-PRIVATE-A';
  const monitor = watch(page, marker);
  await openCash(page, a.email);
  await selectFile(page, a.csv.replace('T1', marker), marker + '.csv');
  await button(page, 'Compare').click();
  await expect(rows(page)).toContainText(marker);
  let release!: () => void;
  const delay = new Promise<void>((r) => {
    release = r;
  });
  let ready!: () => void;
  const pending = new Promise<void>((r) => {
    ready = r;
  });
  let finished!: () => void;
  const done = new Promise<void>((r) => {
    finished = r;
  });
  await page.route(
    '**' + endpoint + '*',
    async (route) => {
      const response = await route.fetch();
      ready();
      await delay;
      try {
        await route.fulfill({ response });
      } finally {
        finished();
      }
    },
    { times: 1 },
  );
  await button(page, 'Compare').click();
  await pending;
  try {
    await expect(rows(page)).toHaveCount(0);
    await button(page, 'Sign out').click();
    await expect(page).toHaveURL(/\/login$/);
    await page.evaluate((id) => {
      const observer = new MutationObserver((records) => {
        if (
          records.some((r) => [r.target, ...r.addedNodes].some((n) => n.textContent?.includes(id)))
        )
          document.body.dataset.leaked = 'true';
      });
      observer.observe(document.body, { characterData: true, childList: true, subtree: true });
    }, marker);
    await login(page, b.email);
    await page.getByRole('link', { name: 'Reports', exact: true }).click();
    await page.getByRole('link', { name: 'Cash activity' }).click();
    await expect(page.getByText('No cash movements in this period.')).toBeVisible();
  } finally {
    release();
  }
  await done;
  await expect(page.getByLabel('Statement CSV')).toHaveValue('');
  await expect(page.locator('body')).not.toHaveAttribute('data-leaked', 'true');
  await expect(page.locator('tbody tr')).toHaveCount(0);
  await monitor.verify();
});

test('cash activity review keyboard access and translated results on narrow and wide screens', async ({
  page,
  request,
}) => {
  const a = await cashFixture(request);
  await openCash(page, a.email);
  for (const [language, title] of [
    ['en', 'Cash activity'],
    ['de', 'Zahlungsbewegungen'],
    ['fr', 'Flux de trésorerie'],
  ]) {
    await page.evaluate((lang) => localStorage.setItem('ib_locale', lang), language);
    await page.reload();
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
    await page
      .locator('input[type=file]')
      .setInputFiles({ name: 'example.csv', mimeType: 'text/csv', buffer: Buffer.from(a.csv) });
    const panel = page.getByRole('region').filter({ has: page.locator('input[type=file]') });
    await panel.getByRole('button', { name: /^(Compare|Vergleichen|Comparer)$/ }).press('Enter');
    await expect(panel.locator('tbody tr')).toHaveCount(9);
    for (const width of [390, 1360]) {
      await page.setViewportSize({ width, height: 920 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      const actions = panel.getByRole('button', {
        name: /^(Compare|Vergleichen|Comparer|Clear|Leeren|Effacer)$/,
      });
      const tops = await actions.evaluateAll((nodes) =>
        nodes.map((node) => node.getBoundingClientRect().top),
      );
      expect(tops).toHaveLength(2);
      expect(tops[0]).toBe(tops[1]);
      await scan(page);
    }
    if (language === 'en') {
      await button(page, 'Clear').press('Enter');
      await expect(page.getByLabel('Statement CSV')).toBeFocused();
      await expect(rows(page)).toHaveCount(0);
    }
  }
});

test('cash activity coverage counts every transfer once without a second read', async ({
  page,
  request,
}) => {
  const monitor = watch(page, 'NO-LEAK');
  const a = await cashFixture(request);
  await openCash(page, a.email);
  const before = monitor.reads();
  await selectFile(page, a.csv);
  await button(page, 'Compare').click();
  await button(page, 'Receipt coverage').click();
  const coverage = page.getByRole('table', { name: 'Receipt coverage' });
  await expect(coverage.locator('tbody tr')).toHaveCount(7);
  for (const id of a.ids) await expect(coverage.getByText(id, { exact: true })).toHaveCount(1);
  for (const [name, n] of Object.entries({ Paired: 2, Review: 4, 'No line': 1 })) {
    await expect(coverage.locator('tbody').getByText(name, { exact: true })).toHaveCount(n);
  }
  await page.getByLabel('Review status').selectOption('NO_LINE');
  await expect(coverage.locator('tbody tr')).toHaveCount(1);
  await expect(coverage).toContainText('€60.00');
  await expect(coverage).toContainText(a.numbers[5]);
  await button(page, 'Statement rows').click();
  await expect(rows(page).locator('tbody tr')).toHaveCount(9);
  expect(monitor.reads() - before).toBe(1);
  await monitor.verify();
});

test('cash activity mapping previews locally, prevents reused fields and clears on replacement', async ({
  page,
  request,
}) => {
  const marker = 'PRIVATE-FIELD';
  const monitor = watch(page, marker);
  const a = await cashFixture(request);
  await openCash(page, a.email);
  const before = monitor.reads();
  const data = [
    'Code;Money;Date;Currency;Reference;"' + marker + ';extra"',
    ...a.lines.map(([id, date, ref, amount, currency]) =>
      [id, amount, date, currency, ref, marker].join(';'),
    ),
  ].join('\r\n');
  await selectFile(page, data);
  await page.getByLabel('Map columns').press('Space');
  await page.getByLabel('Delimiter').selectOption(';');
  await button(page, 'Preview headers').press('Enter');
  const mapping = page.locator('fieldset');
  const select = (name: string) => mapping.getByRole('combobox', { name, exact: true });
  for (const [name, index] of Object.entries({
    'Transaction ID': 0,
    'Booking date': 2,
    Reference: 4,
    Amount: 1,
    Currency: 1,
  })) {
    await select(name).selectOption(String(index));
  }
  await expect(page.getByRole('alert')).toContainText('different column');
  await expect(button(page, 'Compare')).toBeDisabled();
  // Use native option type-ahead. Arrow keys can open an uncommitted system menu on macOS.
  await select('Currency').press('4');
  await expect(select('Currency')).toHaveValue('3');
  expect(monitor.reads()).toBe(before);
  await button(page, 'Compare').press('Enter');
  const table = rows(page);
  await expect(table.locator('tbody tr')).toHaveCount(9);
  for (const [n, status] of [
    'Candidate',
    'Ambiguous',
    'Duplicate ID',
    'Duplicate ID',
    'Reversal to review',
    'Candidate',
    'Unmatched',
    'Unmatched',
    'Excluded',
  ].entries()) {
    await expect(table.locator('tbody tr').nth(n)).toContainText(status);
  }
  expect(monitor.reads() - before).toBe(1);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await scan(page);
  await selectFile(page, data, 'another.csv');
  await expect(mapping).toHaveCount(0);
  await expect(table).toHaveCount(0);
  await expect(page.getByLabel('Map columns')).not.toBeChecked();
  await monitor.verify();
});
