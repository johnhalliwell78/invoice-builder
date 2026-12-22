import { expect, test } from '@playwright/test';
import { button } from './fixtures';
import { cashFixture, header, openCash, selectFile } from './cashFixture';

test('cash scale cancels a busy worker, accepts 10,000 rows and refuses the next record', async ({
  page,
  request,
}) => {
  const a = await cashFixture(request, false);
  const lines = Array.from(
    { length: 10000 },
    (_, n) => 'L' + n + ',' + a.today + ',UNKNOWN,1.00,EUR',
  );
  const csv = [header, ...lines].join('\n');
  // Dispatch Cancel from the first worker handoff, independent of machine speed.
  await page.addInitScript(() => {
    let first = true;
    window.Worker = class extends Worker {
      override postMessage(message: unknown) {
        super.postMessage(message);
        if (first && (message as { type?: string })?.type === 'start') {
          first = false;
          queueMicrotask(() =>
            Array.from(document.querySelectorAll('button'))
              .find((el) => el.textContent === 'Cancel')
              ?.click(),
          );
        }
      }
    };
  });
  await openCash(page, a.email);
  const rows = page.getByRole('table', { name: 'Statement rows' });
  await selectFile(page, csv);
  await button(page, 'Compare').click();
  await expect(page.getByLabel('Statement CSV')).toBeFocused();
  await expect(page.getByLabel('Statement CSV')).toHaveValue('');
  await expect(rows).toHaveCount(0);
  await selectFile(page, csv);
  await button(page, 'Compare').click();
  await expect(rows.locator('tbody tr')).toHaveCount(25);
  await expect(page.getByLabel('Review status').locator('option[value=UNMATCHED]')).toHaveText(
    'Unmatched (10000)',
  );
  await button(page, 'Next page').click();
  await expect(rows.getByText('L25', { exact: true })).toBeVisible();
  await selectFile(page, csv + '\n' + lines[0]);
  await expect(rows).toHaveCount(0);
  await button(page, 'Compare').click();
  await expect(page.getByRole('alert')).toContainText('10,000');
  await expect(rows).toHaveCount(0);
  await selectFile(page, a.csv);
  await button(page, 'Compare').click();
  await expect(rows.getByText('Candidate', { exact: true })).toBeVisible();
  await page.getByLabel('From', { exact: true }).fill('2020-01-01');
  await expect(rows).toHaveCount(0);
  await page.getByLabel('From', { exact: true }).fill(a.today.slice(0, 8) + '01');
  await expect(page.getByLabel('Statement CSV')).toHaveValue('');
});
