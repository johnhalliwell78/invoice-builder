import { useQuery } from '@tanstack/react-query';
import { getDashboard } from '@/api/dashboard';
import { useUtcRefresh } from './useUtcRefresh';

const queryKey = ['dashboard'] as const;

export function useDashboard() {
  useUtcRefresh(queryKey);
  return useQuery({
    queryKey,
    queryFn: ({ signal }) => getDashboard(signal),
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
  });
}
