import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toastApiError } from '@/lib/toastApiError';
import { toast } from 'sonner';

import { useReversePayment } from '@/hooks/useInvoices';
import type { Payment, ReversalReason } from '@/api/invoices';
import { Modal } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const REASONS: ReversalReason[] = ['REFUND', 'DISPUTE', 'ADJUSTMENT'];

interface Props {
  open: boolean;
  onClose: () => void;
  payment: Payment | null;
  /** How much of this payment has not already been given back. */
  reversible: string;
}

export function RefundPaymentDialog({ open, onClose, payment, reversible }: Props) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState(reversible);
  const [reason, setReason] = useState<ReversalReason>('REFUND');
  const [note, setNote] = useState('');
  const reverse = useReversePayment();

  // Re-seed only as the dialog opens, so a background refetch cannot
  // overwrite what the operator is typing.
  const [wasOpen, setWasOpen] = useState(false);
  if (open && !wasOpen) {
    setWasOpen(true);
    setAmount(reversible);
    setNote('');
  } else if (!open && wasOpen) {
    setWasOpen(false);
  }

  async function submit() {
    if (!payment) return;
    try {
      await reverse.mutateAsync({
        paymentId: payment.id,
        payload: { amount, reason, note: note.trim() || undefined },
      });
      toast.success(t('payments.reversal.recorded'));
      setNote('');
      onClose();
    } catch (err) {
      toastApiError(err, t('auth.errors.default'));
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('payments.reversal.title')}
      description={t('payments.reversal.description', { amount: reversible })}
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="refund-amount">{t('payments.fields.amount')}</Label>
          <Input id="refund-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="refund-reason">{t('payments.reversal.reason')}</Label>
          <select id="refund-reason"
            className="h-10 w-full rounded-md border bg-background px-3 text-sm"
            value={reason}
            onChange={(e) => setReason(e.target.value as ReversalReason)}
          >
            {REASONS.map((r) => (
              <option key={r} value={r}>
                {t(`payments.reversal.reasons.${r}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="refund-note">{t('payments.fields.note')}</Label>
          <Input id="refund-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="button" disabled={reverse.isPending || !/^\d{1,13}(?:\.\d{1,2})?$/.test(amount) || Number(amount) <= 0 || Number(amount) > Number(reversible)} onClick={() => void submit()}>
            {reverse.isPending ? t('common.saving') : t('payments.reversal.confirm')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
