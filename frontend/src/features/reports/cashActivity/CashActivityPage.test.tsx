import { afterEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import i18n from '@/i18n';
import { api } from '@/api/client';
import CashActivityPage from './CashActivityPage';

const day = new Date().toISOString().slice(0, 10);
const example = {
  from: day.slice(0, 8) + '01',
  to: day,
  readAt: day + 'T00:42:00Z',
  events: [
    {
      eventId: '38c9c02e-5121-4916-8295-5a22f0e6b461',
      paymentId: '846cedd2-ee24-4183-ad60-9ff239974e38',
      invoiceId: '38a14247-3814-46f0-98ba-cdc2b40aa5d1',
      invoiceNumber: 'INV-0041',
      occurredOn: day,
      kind: 'REVERSAL',
      amount: '0.01',
      currency: 'EUR',
      method: 'CARD',
      hasReversal: true,
    },
    {
      eventId: '193fb413-b319-4c35-a624-32cc79dc4568',
      paymentId: '193fb413-b319-4c35-a624-32cc79dc4568',
      invoiceId: '88c2ce26-907b-4cf7-b44d-e9a0403b26c6',
      invoiceNumber: 'INV-0042',
      occurredOn: day,
      kind: 'RECEIPT',
      amount: '40.00',
      currency: 'USD',
      method: 'BANK_TRANSFER',
      hasReversal: false,
    },
  ],
  totals: [
    { currency: 'EUR', received: '0.00', reversed: '0.01', net: '-0.01' },
    { currency: 'USD', received: '40.00', reversed: '0.00', net: '40.00' },
  ],
};
function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <CashActivityPage />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
afterEach(async () => {
  vi.restoreAllMocks();
  await act(() => i18n.changeLanguage('en').then(() => {}));
});

it.each([
  ['en', '-€0.01'],
  ['de', '-0,01\u00a0€'],
  ['fr', '-0,01\u00a0€'],
])('keeps negative cents, dates and separate balances in %s', async (lang, value) => {
  await i18n.changeLanguage(lang);
  vi.spyOn(api, 'get').mockResolvedValue({ data: { data: example } });
  show();
  const link = await screen.findByRole('link', { name: 'INV-0041' });
  expect(link).toHaveAttribute('href', '/invoices/' + example.events[0].invoiceId);
  expect(screen.getAllByText(value, { normalizer: (text) => text }).length).toBeGreaterThanOrEqual(
    2,
  );
  expect(screen.getByText('USD')).toBeVisible();
  expect(document.querySelector('time[datetime="' + day + '"]')).not.toBeNull();
});
it('reports a range limit and never issues a request for a 32-day period', async () => {
  const get = vi.spyOn(api, 'get').mockRejectedValue({
    isAxiosError: true,
    response: { status: 422, data: { code: 'ACTIVITY_RANGE_TOO_LARGE' } },
  });
  show();
  expect(await screen.findByRole('alert')).toHaveTextContent('10,000');
  fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-01-01' } });
  fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-02-01' } });
  expect(screen.getByRole('alert')).toHaveTextContent('31');
  expect(get).toHaveBeenCalledTimes(1);
});
it('shows the next activity page and clears stale data on refresh failure', async () => {
  const events = Array.from({ length: 26 }, (_, i) => {
    const id = example.events[1].eventId.slice(0, -2) + String(i).padStart(2, '0');
    return { ...example.events[1], eventId: id, paymentId: id, invoiceNumber: 'S-' + i };
  });
  const data = {
    ...example,
    events,
    totals: [{ ...example.totals[1], net: '1040.00', received: '1040.00' }],
  };
  vi.spyOn(api, 'get')
    .mockResolvedValueOnce({ data: { data } })
    .mockRejectedValueOnce(new Error('offline'));
  const user = userEvent.setup();
  show();
  const table = await screen.findByRole('table', { name: 'Cash movements' });
  expect(within(table).getAllByRole('link')).toHaveLength(25);
  await user.click(screen.getByRole('button', { name: 'Next movements' }));
  expect(within(table).getByText('S-25')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText('S-25')).toBeNull();
});
