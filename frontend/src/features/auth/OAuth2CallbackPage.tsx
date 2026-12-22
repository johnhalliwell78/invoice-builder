import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useAuthPageActive } from './useAuthPageActive';

import { getCurrentUser } from '@/api/auth';
import { useAuthStore } from '@/store/authStore';

/**
 * Lands here after the backend's OAuth2 success handler redirects with
 * #access_token=...&token_type=Bearer&expires_in=...
 * Reads the token, fetches the user profile, then navigates to /.
 */
export default function OAuth2CallbackPage() {
  const navigate = useNavigate();
  const active = useAuthPageActive();
  const setAuth = useAuthStore((s) => s.setAuth);
  const { t } = useTranslation();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const fragment = window.location.hash.replace(/^#/, '');
    const params = new URLSearchParams(fragment);
    const accessToken = params.get('access_token');

    if (!accessToken) {
      toast.error(t('auth.errors.default'));
      navigate('/login', { replace: true });
      return;
    }

    // Verify the token before pairing it with a user in the shared store.
    history.replaceState(null, '', window.location.pathname);

    getCurrentUser(accessToken)
      .then((user) => {
        if (!active()) return;
        setAuth(accessToken, user);
        navigate('/', { replace: true });
      })
      .catch(() => {
        if (!active()) return;
        toast.error(t('auth.errors.default'));
        navigate('/login', { replace: true });
      });
  }, [active, navigate, setAuth, t]);

  return (
    <div className="flex min-h-screen items-center justify-center text-muted-foreground">
      {t('common.loading')}
    </div>
  );
}
