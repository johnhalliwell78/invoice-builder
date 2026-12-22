import { useTranslation } from 'react-i18next';
import { Modal } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import type { useDraftEditor } from './useDraftEditor';

type Editor = ReturnType<typeof useDraftEditor>;

export function DraftStatus({ editor }: { editor: Editor }) {
  const { t } = useTranslation();
  const { phase, context, blocker } = editor;
  const pending = editor.saving || context.unconfirmed;
  const message = {
    customerMissing: context.docType === 'CREDIT_NOTE' ? 'creditCustomerMissing' : 'customerMissing',
    reading: 'reading', readFailed: 'readFailed', review: 'changed', closed: 'closed',
    missing: 'missing', exhausted: 'exhausted', invalid: 'invalid', offline: 'offline',
    unavailable: 'unavailable', dirty: '', saving: '', validating: '', loading: '', clean: '', retired: '',
  }[phase];

  return (
    <>
      <div role="status" className="mb-3 text-sm text-muted-foreground">
        {editor.saving ? t('common.saving') : phase === 'dirty' ? t('draftEditor.unsaved') : ''}
      </div>
      {message && (
        <div role="alert" className="mb-4 max-w-4xl space-y-2 rounded-md border p-3">
          {context.unconfirmed && <p>{t('draftEditor.unconfirmed')}</p>}
          <p>{t(`draftEditor.${message}`)}</p>
          {phase === 'readFailed' && (
            <Button variant="outline" onClick={editor.retry}>{t('draftEditor.retry')}</Button>
          )}
          {phase === 'review' && (
            <Button variant="outline" onClick={editor.discard}>{t('draftEditor.discard')}</Button>
          )}
        </div>
      )}
      {blocker.state === 'blocked' && (
        <Modal open onClose={() => blocker.reset()} title={t('draftEditor.leaveTitle')} footer={
          <>
            <Button variant="outline" onClick={() => blocker.reset()}>{t('draftEditor.stay')}</Button>
            <Button onClick={() => blocker.proceed()}>
              {t(pending ? 'draftEditor.leaveAnyway' : 'draftEditor.leave')}
            </Button>
          </>
        }>
          {t(pending ? 'draftEditor.leavePending' : 'draftEditor.leaveText')}
        </Modal>
      )}
    </>
  );
}
