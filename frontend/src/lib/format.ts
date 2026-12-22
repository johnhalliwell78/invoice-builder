export function formatCurrency(amount: string | number, currency: string, locale?: string) {
  const num = typeof amount === 'string' ? Number(amount) : amount;
  if (Number.isNaN(num)) return String(amount);
  if (!/^[a-z]{3}$/i.test(currency)) {
    const decimal = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    return `${decimal.format(num)} ${currency}`;
  }
  const format = new Intl.NumberFormat(locale ?? undefined, {
    style: 'currency',
    currency,
  });
  // The ledger keeps two decimals even for currencies such as JPY.
  if (!Number.isInteger(num) && (format.resolvedOptions().maximumFractionDigits ?? 2) < 2) {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
    }).format(num);
  }
  return format.format(num);
}

export function formatDate(iso: string, locale?: string) {
  if (!iso) return '';
  const d = new Date(iso);
  return new Intl.DateTimeFormat(locale ?? undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: /^\d{4}-\d{2}-\d{2}$/.test(iso) ? 'UTC' : undefined,
  }).format(d);
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function addDaysIso(base: string, days: number): string {
  const d = new Date(base);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
