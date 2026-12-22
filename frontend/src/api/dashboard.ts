import { z } from 'zod';
import { aggregate } from '@/lib/receivableFormat';
import { api } from './client';
import type { ApiEnvelope, InvoiceStatus } from '@/types/api';

const tile = z.object({
  currency: z.string(),
  outstanding: z.number(),
  overdue: z.number(),
  outstandingExact: aggregate,
  overdueExact: aggregate,
  paidThisMonth: z.number(),
});

export type CurrencyTile = z.infer<typeof tile>;

export interface MonthAmount {
  month: string;
  currency: string;
  total: string;
}

export interface MonthCount {
  month: string;
  count: number;
}

export interface RecentInvoice {
  id: string;
  invoiceNumber: string;
  status: InvoiceStatus;
  total: string;
  currency: string;
  customerName: string;
  updatedAt: string;
}

export interface Dashboard {
  tiles: CurrencyTile[];
  statusCounts: Partial<Record<InvoiceStatus, number>>;
  revenueByMonth: MonthAmount[];
  customersByMonth: MonthCount[];
  recentInvoices: RecentInvoice[];
}

export async function getDashboard(signal?: AbortSignal): Promise<Dashboard> {
  const res = await api.get<ApiEnvelope<Dashboard>>('/api/v1/dashboard', { signal });
  const data = res.data.data;
  return { ...data, tiles: z.array(tile).parse(data.tiles) };
}
