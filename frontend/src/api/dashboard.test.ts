import { afterEach, expect, it, vi } from 'vitest';
import { api } from './client';
import { getDashboard } from './dashboard';

afterEach(() => vi.restoreAllMocks());

it.each([null, undefined, 50, '50.123'])(
  'rejects an inexact aggregate %j instead of substituting a rounded amount',
  async (overdueExact) => {
    const tile = {
      currency: 'EUR',
      outstanding: 90,
      overdue: 50,
      paidThisMonth: 0,
      outstandingExact: '90.00',
      overdueExact,
    };
    vi.spyOn(api, 'get').mockResolvedValue({ data: { data: { tiles: [tile] } } });
    await expect(getDashboard()).rejects.toThrow();
  },
);
