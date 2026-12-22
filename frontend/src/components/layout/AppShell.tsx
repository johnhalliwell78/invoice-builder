import { useRef, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  LogOut,
  Menu,
  Wallet,
  LayoutDashboard,
  FileText,
  FileClock,
  FileMinus,
  Package,
  Repeat,
  Users,
  BarChart3,
  Settings,
} from 'lucide-react';

import { logout as logoutApi } from '@/api/auth';
import { useAuthStore } from '@/store/authStore';
import { useNotificationSocket } from '@/hooks/useNotificationSocket';
import { Button } from '@/components/ui/button';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { NotificationBell } from '@/components/NotificationBell';
import { cn } from '@/lib/utils';

export function AppShell() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const session = useAuthStore((s) => s.session);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  useNotificationSocket();

  async function handleLogout() {
    const current = useAuthStore.getState();
    if (session !== current.session || !current.user) return;
    current.clearAuth({ loggingOut: true });
    const pending = useAuthStore.getState().session;
    try {
      await logoutApi(current.user.id);
    } catch {
      if (pending === useAuthStore.getState().session) toast.error(t('auth.errors.logoutFailed'));
    } finally {
      if (pending === useAuthStore.getState().session) {
        useAuthStore.getState().markInitialized();
        navigate('/login', { replace: true });
      }
    }
  }

  const navItems = [
    { to: '/', label: t('nav.dashboard'), icon: LayoutDashboard, end: true },
    { to: '/receivables', label: t('nav.receivables'), icon: Wallet },
    { to: '/invoices', label: t('nav.invoices'), icon: FileText },
    { to: '/estimates', label: t('nav.estimates'), icon: FileClock },
    { to: '/credit-notes', label: t('nav.creditNotes'), icon: FileMinus },
    { to: '/recurring', label: t('nav.recurring'), icon: Repeat },
    { to: '/customers', label: t('nav.customers'), icon: Users },
    { to: '/products', label: t('nav.products'), icon: Package },
    { to: '/reports', label: t('nav.reports'), icon: BarChart3 },
    { to: '/settings', label: t('nav.settings'), icon: Settings },
  ];

  return (
    <div
      className="bg-muted/30 grid min-h-screen grid-cols-1 grid-rows-[auto_auto_1fr] lg:grid-cols-[16rem_minmax(0,1fr)] lg:grid-rows-[auto_1fr]"
      onKeyDown={(event) => {
        if (menuOpen && event.key === 'Escape') {
          setMenuOpen(false);
          menuButton.current?.focus();
        }
      }}
    >
      <header className="bg-background flex items-center justify-between border-b px-4 py-3 lg:col-start-2 lg:justify-end lg:px-8">
        <Button
          ref={menuButton}
          className="lg:hidden"
          variant="ghost"
          size="icon"
          aria-controls="main-menu"
          aria-label={t('nav.menu')}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(!menuOpen)}
        >
          <Menu className="size-5" aria-hidden />
        </Button>
        <Link to="/" className="font-semibold lg:hidden" onClick={() => setMenuOpen(false)}>
          {t('app.name')}
        </Link>
        <NotificationBell />
      </header>
      <aside
        id="main-menu"
        className={cn(
          menuOpen ? 'flex' : 'hidden',
          'bg-background min-w-0 flex-col gap-6 border-r p-4 lg:row-span-2 lg:row-start-1 lg:flex',
        )}
      >
        <Link to="/" className="hidden px-2 text-lg font-semibold tracking-tight lg:block">
          {t('app.name')}
        </Link>
        <nav className="flex flex-col gap-1">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={() => setMenuOpen(false)}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                  isActive
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
                )
              }
            >
              <item.icon className="h-4 w-4" />
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto flex flex-col gap-2 px-2">
          <LanguageSwitcher />
          {user && (
            <div className="bg-card rounded-md border p-2 text-xs">
              <div className="font-medium">{user.fullName}</div>
              <div className="text-muted-foreground truncate">{user.email}</div>
            </div>
          )}
          <Button variant="ghost" size="sm" onClick={() => void handleLogout()} disabled={!user}>
            <LogOut className="mr-2 h-4 w-4" />
            {t('nav.logout')}
          </Button>
        </div>
      </aside>
      <main className="row-start-3 min-w-0 p-4 sm:p-8 lg:col-start-2 lg:row-start-2">
        <Outlet />
      </main>
    </div>
  );
}
