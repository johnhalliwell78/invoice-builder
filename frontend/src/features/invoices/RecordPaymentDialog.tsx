import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toastApiError } from '@/lib/toastApiError';
import { toast } from 'sonner';

import { useRecordPayment } from '@/hooks/useInvoices';
import type { PaymentMethod } from '@/api/invoices';
import { Modal } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { todayIso } from '@/lib/format';

const METHODS: PaymentMethod[] = ['BANK_TRANSFER', 'CARD', 'CASH', 'PAYPAL', 'OTHER'];

interface Props {
  open: boolean;
  onClose: () => void;
  invoiceId: string;
  invoiceNumber: string;
  /** Remaining balance, used as the default amount. */
  balance: string;
}

export function RecordPaymentDialog({ open, onClose, invoiceId, invoiceNumber, balance }: Props) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState(balance);
  const [method, setMethod] = useState<PaymentMethod>('BANK_TRANSFER');
  const [paidOn, setPaidOn] = useState(todayIso());
  const [note, setNote] = useState('');
  const record = useRecordPayment(invoiceId);

  // Re-seed the default amount only when the dialog transitions to open —
  // a background refetch must not clobber what the user is typing.
  const [wasOpen, setWasOpen] = useState(false);
  if (open && !wasOpen) {
    setWasOpen(true);
    setAmount(balance);
    setNote('');
    setPaidOn(todayIso());
  } else if (!open && wasOpen) {
    setWasOpen(false);
  }

  async function submit() {
    try {
      await record.mutateAsync({
        amount,
        method,
        paidOn: paidOn || undefined,
        note: note.trim() || undefined,
      });
      toast.success(t('payments.recorded'));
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
      title={t('payments.dialog.title', { number: invoiceNumber })}
      description={t('payments.dialog.description', { balance })}
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="payment-amount">{t('payments.fields.amount')}</Label>
          <Input id="payment-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="payment-method">{t('payments.fields.method')}</Label>
          <select id="payment-method"
            className="h-10 w-full rounded-md border bg-background px-3 text-sm"
            value={method}
            onChange={(e) => setMethod(e.target.value as PaymentMethod)}
          >
            {METHODS.map((m) => (
              <option key={m} value={m}>
                {t(`payments.method.${m}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="payment-paidOn">{t('payments.fields.paidOn')}</Label>
          <Input id="payment-paidOn"
            type="date"
            max={todayIso()}
            value={paidOn}
            onChange={(e) => setPaidOn(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="payment-note">{t('payments.fields.note')}</Label>
          <Input id="payment-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="button" disabled={record.isPending || !/^\d{1,13}(?:\.\d{1,2})?$/.test(amount) || Number(amount) <= 0 || Number(amount) > Number(balance)} onClick={() => void submit()}>
            {record.isPending ? t('common.saving') : t('payments.dialog.confirm')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
