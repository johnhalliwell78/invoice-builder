import { z } from 'zod';

// Aggregates may exceed both a single NUMERIC(15,2) and JS's safe integer range.
export const aggregate = z.string().regex(/^(0|[1-9]\d*)\.\d{2}$/);

export function isQueueCurrency(code: string) {
  return /^[A-Z]{3}$/.test(code);
}

export function formatReceivable(amount: string, currency: string, locale?: string) {
  const [whole, cents] = amount.split('.');
  const isCode = /^[a-z]{3}$/i.test(currency);
  const formatter = new Intl.NumberFormat(locale, {
    ...(isCode ? { style: 'currency', currency } : {}),
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const formatted = formatter
    .formatToParts(BigInt(whole))
    .map(({ type, value }) => (type === 'fraction' ? cents : value))
    .join('');
  return isCode || !currency ? formatted : `${formatted} ${currency}`;
}
