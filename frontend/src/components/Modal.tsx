import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'md' | 'lg' | 'xl';
}

const SIZE_CLASS: Record<NonNullable<ModalProps['size']>, string> = {
  md: 'max-w-md',
  lg: 'max-w-2xl',
  xl: 'max-w-5xl',
};

/** Lightweight controlled modal — Tailwind overlay + Esc-to-close. */
export function Modal({ open, onClose, title, description, children, footer, size = 'md' }: ModalProps) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDivElement>(null);

  // Keep the trigger and scroll position across parent rerenders. Handlers
  // can change on every keystroke, so only the open state controls this effect.
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!open || !node) return;
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const visible = (item: HTMLElement) => {
      // Include ancestors hidden by responsive CSS, even in test DOMs without layout.
      for (let el: HTMLElement | null = item; el && el !== node; el = el.parentElement) {
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
          return false;
        }
      }
      return true;
    };
    const controls = () => Array.from(node.querySelectorAll<HTMLElement>(
      'button, input:not([type="hidden"]), select, textarea, a[href], iframe, [tabindex]',
    )).filter((item) => item.tabIndex >= 0 && !item.matches(':disabled') &&
      !item.closest('[hidden], [inert], [aria-hidden="true"]') && visible(item));
    const focusFirst = () => (controls()[0] ?? node).focus();
    const contain = (event: FocusEvent) => {
      if (event.target instanceof Node && !node.contains(event.target)) focusFirst();
    };
    const wrap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || event.defaultPrevented) return;
      const items = controls();
      const first = items[0] ?? node;
      const last = items.at(-1) ?? node;
      if (document.activeElement === (event.shiftKey ? first : last) ||
          !node.contains(document.activeElement) || document.activeElement === node) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    focusFirst();
    document.addEventListener('keydown', wrap);
    document.addEventListener('focusin', contain);
    return () => {
      document.removeEventListener('keydown', wrap);
      document.removeEventListener('focusin', contain);
      document.body.style.overflow = overflow;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      ref={dialog}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          onClose();
        }
      }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <div
        className="absolute inset-0 bg-foreground/30 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className={cn(
          'relative flex max-h-[90vh] w-full flex-col rounded-xl border bg-card shadow-2xl',
          SIZE_CLASS[size],
        )}
      >
        <header className="flex items-start justify-between gap-3 border-b p-5">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
            {description && <p className="text-sm text-muted-foreground">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 hover:bg-accent"
            aria-label={t('common.close')}
          >
            <X className="h-4 w-4" />
          </button>
        </header>
        <div className="flex-1 overflow-auto p-5">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t p-4">{footer}</div>}
      </div>
    </div>
  );
}
