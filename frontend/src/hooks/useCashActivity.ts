import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getCashActivity, type Range } from '@/api/cashActivity';
import { useUtcRefresh } from './useUtcRefresh';

export const cashActivityKey = ({ from, to }: Range) =>
  ['reports', 'cash-activity', from, to] as const;

export function useCashActivity({ from, to }: Range) {
  const queryKey = useMemo(() => cashActivityKey({ from, to }), [from, to]);
  useUtcRefresh(queryKey);
  return useQuery({
    queryKey,
    queryFn: ({ signal }) => getCashActivity({ from, to }, signal),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
  });
}
