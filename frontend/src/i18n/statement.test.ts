import { expect, it } from 'vitest';
import i18n, { SUPPORTED_LOCALES } from './index';

function placeholders(value: unknown): unknown {
  if (typeof value === 'string') return value.match(/\{\{\w+\}\}/g)?.sort() ?? [];
  if (!value || typeof value !== 'object') throw new Error('Missing translation');
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [key, placeholders(child)]),
  );
}

it('loads draft comparison with its dialog and preserves every translation key', async () => {
  expect(i18n.exists('draftEditor.saved')).toBe(false);
  await import('@/features/invoices/InvoiceFormPage');
  expect(i18n.exists('draftEditor.saved')).toBe(true);
  expect(i18n.exists('draftEditor.previewError')).toBe(false);
  expect(i18n.exists('draftAction.previewError')).toBe(false);
  await import('@/features/invoices/InvoiceDetailPage');
  expect(i18n.exists('draftAction.previewError')).toBe(true);
  expect(i18n.exists('draftReview.title')).toBe(false);
  await import('@/features/invoices/draft/DraftConflictReview');
  for (const section of ['draftEditor', 'draftAction', 'draftReview']) {
    const source = placeholders(i18n.getResource('en', 'translation', section));
    for (const locale of SUPPORTED_LOCALES) {
      expect(placeholders(i18n.getResource(locale, 'translation', section))).toEqual(source);
    }
  }
});

it('loads review copy with the issuer page and preserves all locale keys and variables', async () => {
  expect(i18n.exists('cashActivity.title')).toBe(true);
  expect(i18n.exists('statement.title')).toBe(false);
  await import('@/features/reports/cashActivity/CashActivityPage');
  for (const section of ['statement', 'cashActivity']) {
    const source = placeholders(i18n.getResource('en', 'translation', section));
    for (const locale of SUPPORTED_LOCALES) {
      expect(placeholders(i18n.getResource(locale, 'translation', section))).toEqual(source);
    }
  }
});
