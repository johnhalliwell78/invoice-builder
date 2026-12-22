import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getReceivables, type ReceivablesFilters } from '@/api/receivables';
import { useUtcRefresh } from './useUtcRefresh';

export function useReceivables(filters: ReceivablesFilters) {
  const queryKey = useMemo(() => ['invoices', 'receivables', filters], [filters]);
  useUtcRefresh(queryKey);
  return useQuery({
    queryKey,
    queryFn: ({ signal }) => getReceivables(filters, signal),
    // Back may reuse an observer with a previously cached filter. It still needs a new GET.
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    retry: false,
  });
}
