import { useEffect, useState } from 'react';
import { RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';

import './i18n';
import { router } from './router';
import { bootstrapAuth } from './api/client';
import { useAuthStore } from './store/authStore';

function Session() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: 1,
            refetchOnWindowFocus: false,
            staleTime: 30_000,
          },
        },
      }),
  );
  useEffect(() => () => queryClient.clear(), [queryClient]);

  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <Toaster position="top-right" />
    </QueryClientProvider>
  );
}

function App() {
  const session = useAuthStore((s) => s.session);
  useEffect(() => {
    if (location.pathname.startsWith('/i/') || location.pathname === '/auth/oauth2/callback') {
      useAuthStore.getState().markInitialized();
    } else {
      void bootstrapAuth();
    }
  }, []);

  // Remount observers and local form state too. A late result can only reach a retired cache.
  return <Session key={session} />;
}

export default App;
