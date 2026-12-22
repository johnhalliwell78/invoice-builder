import { useEffect, useRef, useState } from 'react';
import { isCancel } from 'axios';
import { draftActionError, type DraftActionError } from './draftAction';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useTranslation } from 'react-i18next';
import { toastApiError } from '@/lib/toastApiError';
import { toast } from 'sonner';
import { Send } from 'lucide-react';

import { useEmailPreview, useResendInvoice, useSendInvoice } from '@/hooks/useInvoices';
import type { SendInvoicePayload } from '@/api/invoices';
import { findInvalidEmail, parseEmailList } from '@/lib/email';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Modal } from '@/components/Modal';

const schema = z
  .object({
    recipient: z.string().min(1).email(),
    cc: z.string().optional(),
    bcc: z.string().optional(),
    subject: z.string().max(255).optional(),
    message: z.string().max(4000).optional(),
  })
  .superRefine((values, ctx) => {
    (['cc', 'bcc'] as const).forEach((field) => {
      if (findInvalidEmail(parseEmailList(values[field] ?? ''))) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [field], message: 'invalid' });
      }
    });
  });
type FormValues = z.infer<typeof schema>;

interface Props {
  draftRevision: string;
  editable?: boolean;
  onReview?: (message: DraftActionError) => void;
  open: boolean;
  onClose: () => void;
  invoiceId: string;
  invoiceNumber: string;
  defaultRecipient: string | null;
  mode?: 'send' | 'resend';
  onSent?: () => void;
}

export function SendInvoiceDialog(props: Props) {
  return props.open ? <OpenDialog key={props.invoiceId + props.mode} {...props} /> : null;
}

function OpenDialog({
  open, onClose, invoiceId, invoiceNumber, defaultRecipient, mode = 'send', onSent,
  draftRevision, editable = true, onReview,
}: Props) {
  const { t } = useTranslation();
  const send = useSendInvoice();
  const resend = useResendInvoice();
  const isResend = mode === 'resend';
  const [opening] = useState({ draftRevision });
  const touched = useRef(new Set<string>());
  const alert = useRef<HTMLParagraphElement>(null);
  const preview = useEmailPreview(invoiceId, opening.draftRevision);
  const [problem, setProblem] = useState<DraftActionError>();
  const [initialized, setInitialized] = useState(false);
  const sending = useRef(false);
  const fresh = preview.isFetchedAfterMount && preview.isSuccess ? preview.data : undefined;
  const stale = !isResend && (!editable || draftRevision !== opening.draftRevision ||
    (fresh && fresh.draftRevision !== opening.draftRevision));
  const notice = problem ?? (stale ? 'draftAction.reviewAction' :
    preview.isError ? 'draftAction.previewError' : undefined);
  const ready = isResend || (!!fresh && initialized && !notice);

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { recipient: isResend ? defaultRecipient ?? '' : '', cc: '', bcc: '', subject: '', message: '' },
  });

  useEffect(() => { if (notice) alert.current?.focus(); }, [notice]);

  // A cached or late preview must never overwrite a hand-typed override.
  useEffect(() => {
    if (stale) {
      setProblem(previous => previous ?? 'draftAction.reviewAction');
      return;
    }
    if (!fresh || initialized) return;
    if (!touched.current.has('recipient')) {
      setValue('recipient', fresh.recipientEmail ?? '');
    }
    if (!touched.current.has('subject')) setValue('subject', fresh.subject ?? '');
    if (!touched.current.has('message')) setValue('message', fresh.body ?? '');
    setInitialized(true);
  }, [fresh, stale, initialized, setValue]);

  function close() {
    if (sending.current || isSubmitting) return;
    if (problem) onReview?.(problem);
    onClose();
  }

  async function onSubmit(values: FormValues) {
    if (!ready || sending.current) return;
    sending.current = true;
    const cc = parseEmailList(values.cc ?? '');
    const bcc = parseEmailList(values.bcc ?? '');
    const payload: SendInvoicePayload = {
      recipientEmail: values.recipient,
      cc: cc.length ? cc : undefined,
      bcc: bcc.length ? bcc : undefined,
      subject: values.subject || undefined,
      message: values.message || undefined,
    };
    try {
      if (isResend) {
        await resend.mutateAsync({ id: invoiceId, payload });
        toast.success(t('invoices.resent'));
      } else {
        await send.mutateAsync({ id: invoiceId, draftRevision: opening.draftRevision, payload });
        toast.success(t('invoices.sent'));
      }
      onSent?.();
      onClose();
    } catch (err) {
      if (isCancel(err)) return;
      const issue = isResend ? undefined : draftActionError(err);
      if (issue) setProblem(issue);
      else toastApiError(err, t('auth.errors.default'));
    } finally {
      sending.current = false;
    }
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title={t(isResend ? 'invoices.resendTitle' : 'invoices.sendTitle', { number: invoiceNumber })}
      description={t(isResend ? 'invoices.resendSubtitle' : 'invoices.sendSubtitle')}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={isSubmitting}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="send-invoice-form" disabled={isSubmitting || !ready}>
            <Send className="mr-2 h-4 w-4" />
            {isSubmitting
              ? t('invoices.sending')
              : t(isResend ? 'invoices.actions.resend' : 'invoices.actions.send')}
          </Button>
        </>
      }
    >
      {notice && <p ref={alert} tabIndex={-1} role="alert" className="mb-3 text-sm text-destructive">{t(notice)}</p>}
      <form
        id="send-invoice-form"
        onChangeCapture={event => {
          const field = event.target;
          if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
            touched.current.add(field.name);
          }
        }}
        className="space-y-4"
        onSubmit={(e) => void handleSubmit(onSubmit)(e)}
        noValidate
      >
        <div className="space-y-1.5">
          <Label htmlFor="send-recipient">{t('invoices.fields.recipient')} *</Label>
          <Input
            id="send-recipient"
            type="email"
            aria-invalid={!!errors.recipient}
            placeholder="customer@example.com"
            {...register('recipient')}
          />
          {errors.recipient ? (
            <p className="text-xs text-destructive">{t('invoices.fields.invalidRecipient')}</p>
          ) : (
            <p className="text-xs text-muted-foreground">{t('invoices.fields.recipientHint')}</p>
          )}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="send-cc">{t('invoices.fields.cc')}</Label>
            <Input id="send-cc" aria-invalid={!!errors.cc} {...register('cc')} />
            {errors.cc && (
              <p className="text-xs text-destructive">{t('invoices.fields.invalidEmailList')}</p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="send-bcc">{t('invoices.fields.bcc')}</Label>
            <Input id="send-bcc" aria-invalid={!!errors.bcc} {...register('bcc')} />
            {errors.bcc && (
              <p className="text-xs text-destructive">{t('invoices.fields.invalidEmailList')}</p>
            )}
          </div>
          <p className="-mt-2 text-xs text-muted-foreground sm:col-span-2">
            {t('invoices.fields.ccBccHint')}
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="send-subject">{t('invoices.fields.subject')}</Label>
          <Input
            id="send-subject"
            aria-invalid={!!errors.subject}
            aria-describedby={errors.subject ? 'send-subject-error' : undefined}
            placeholder={t('invoices.fields.subjectPlaceholder')}
            {...register('subject')}
          />
          {errors.subject && (
            <p id="send-subject-error" role="alert" className="text-xs text-destructive">
              {t('draftAction.maxLength', { limit: 255 })}
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="send-message">{t('invoices.fields.message')}</Label>
          <Textarea
            id="send-message"
            aria-invalid={!!errors.message}
            aria-describedby={errors.message ? 'send-message-error' : undefined}
            rows={5}
            placeholder={t('invoices.fields.messagePlaceholder')}
            {...register('message')}
          />
          {errors.message && (
            <p id="send-message-error" role="alert" className="text-xs text-destructive">
              {t('draftAction.maxLength', { limit: 4000 })}
            </p>
          )}
        </div>
      </form>
    </Modal>
  );
}
