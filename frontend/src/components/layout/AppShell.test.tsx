import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import '@/i18n';
import { AppShell } from './AppShell';

vi.mock('@/hooks/useNotificationSocket', () => ({ useNotificationSocket: vi.fn() }));
vi.mock('@/components/NotificationBell', () => ({ NotificationBell: () => null }));

it('opens compact navigation by keyboard and dismisses it on escape and navigation', async () => {
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <AppShell />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const button = screen.getByRole('button', { name: 'Menu' });
  button.focus();
  await user.keyboard('{Enter}');
  expect(button).toHaveAttribute('aria-expanded', 'true');
  const queue = screen.getByRole('link', { name: 'Receivables' });
  queue.focus();
  await user.keyboard('{Escape}');
  expect(button).toHaveFocus();
  expect(button).toHaveAttribute('aria-expanded', 'false');
  await user.click(button);
  await user.click(queue);
  expect(button).toHaveAttribute('aria-expanded', 'false');
  expect(queue).toHaveAttribute('aria-current', 'page');
});
