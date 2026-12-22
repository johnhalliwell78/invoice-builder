import type { FormValues } from './values';

export const units = ['financial', 'notes', 'terms', 'template'] as const;
export type Unit = typeof units[number];
export type Side = 'mine' | 'latest';
export type Choices = Partial<Record<Unit, Side>>;
export type Differences = Record<Unit, Side | 'same' | 'conflict'>;

function decimal(value?: string, optional = false) {
  if (optional && !value) return '0';
  if (!value || !/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return 'invalid:' + String(value);
  const [whole, fraction = ''] = value.replace(/^-/, '').split('.');
  const integer = whole.replace(/^0+/, '') || '0';
  const digits = fraction.replace(/0+$/, '');
  const sign = value.startsWith('-') && (integer !== '0' || digits) ? '-' : '';
  return sign + integer + (digits ? '.' + digits : '');
}

// Compare exactly the inputs in submit order. The database replaces line IDs on every edit.
function normalized(values: FormValues) {
  return {
    financial: JSON.stringify([
      values.customerId, values.currency, values.issueDate, values.dueDate,
      decimal(values.discountAmount, true),
      values.lineItems.map(line => [
        line.description.trim(), decimal(line.quantity), decimal(line.unitPrice),
        decimal(line.taxRate, true), decimal(line.discountPercent, true),
      ]),
    ]),
    notes: values.notes ?? '',
    terms: values.terms ?? '',
    template: values.template,
  };
}

export function equivalent(left: FormValues, right: FormValues) {
  const a = normalized(left);
  const b = normalized(right);
  return units.every(unit => a[unit] === b[unit]);
}

export function compare(original: FormValues, mine: FormValues, latest: FormValues): Differences {
  const base = normalized(original);
  const a = normalized(mine);
  const b = normalized(latest);
  function change(unit: Unit) {
    if (a[unit] === b[unit]) return 'same';
    if (a[unit] === base[unit]) return 'latest';
    if (b[unit] === base[unit]) return 'mine';
    return 'conflict';
  }
  return {
    financial: change('financial'), notes: change('notes'),
    terms: change('terms'), template: change('template'),
  };
}

export function selected(diff: Differences, choices: Choices, unit: Unit): Side | undefined {
  const change = diff[unit];
  if (change === 'same') return 'latest';
  return choices[unit] ?? (change === 'conflict' ? undefined : change);
}

export function resolve(diff: Differences, mine: FormValues, latest: FormValues, choices: Choices): FormValues | null {
  if (units.some(unit => !selected(diff, choices, unit))) return null;
  const source = (unit: Unit) => selected(diff, choices, unit) === 'mine' ? mine : latest;
  // Start from one whole financial set. Never apply price deltas or splice two lists.
  return {
    ...source('financial'),
    notes: source('notes').notes,
    terms: source('terms').terms,
    template: source('template').template,
  };
}
