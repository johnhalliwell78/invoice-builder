import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import type { Review, useDraftEditor } from './useDraftEditor';

const DraftConflictReview = lazy(() => import('./DraftConflictReview'));

type Editor = ReturnType<typeof useDraftEditor>;

export function DraftStatus({ editor }: { editor: Editor }) {
  const { t } = useTranslation();
  const { phase, context, blocker } = editor;
  const [review, setReview] = useState<Review>();
  const [invalid, setInvalid] = useState(false);
  const [outcome, setOutcome] = useState<{ label: 'accepted' | 'applied'; sequence: number }>();
  const status = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (outcome) status.current?.focus();
  }, [outcome]);
  const pending = editor.saving || context.unconfirmed;
  const message = {
    customerMissing: context.docType === 'CREDIT_NOTE' ? 'creditCustomerMissing' : 'customerMissing',
    reading: 'reading', readFailed: 'readFailed', review: 'changed', closed: 'closed',
    missing: 'missing', exhausted: 'exhausted', invalid: 'invalid', offline: 'offline',
    unavailable: 'unavailable', dirty: '', saving: '', validating: '', loading: '', clean: '', retired: '',
  }[phase];

  return (
    <>
      <div ref={status} tabIndex={-1} role="status" className="mb-3 text-sm text-muted-foreground">
        {editor.saving ? t('common.saving') : outcome?.sequence === context.sequence &&
            (phase === 'clean' || phase === 'dirty') ? t(`draftEditor.${outcome.label}`) :
          phase === 'dirty' ? t('draftEditor.unsaved') : ''}
      </div>
      {message && (
        <div role="alert" className="mb-4 max-w-4xl space-y-2 rounded-md border p-3">
          {context.unconfirmed && <p>{t('draftEditor.unconfirmed')}</p>}
          <p>{t(`draftEditor.${message}`)}</p>
          {phase === 'readFailed' && (
            <Button variant="outline" onClick={editor.retry}>{t('draftEditor.retry')}</Button>
          )}
          {phase === 'review' && (
            <>
              {invalid && <p className="text-destructive">{t('draftEditor.invalidReview')}</p>}
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => {
                  const next = editor.beginReview();
                  setInvalid(!next);
                  setReview(next);
                }}>{t('draftEditor.review')}</Button>
                <Button variant="outline" className="h-auto whitespace-normal" onClick={() => {
                  editor.discard();
                  setInvalid(false);
                  setOutcome({ label: 'accepted', sequence: context.sequence });
                }}>{t('draftEditor.discard')}</Button>
              </div>
            </>
          )}
        </div>
      )}
      {review && phase === 'review' && blocker.state === 'unblocked' && (
        <Suspense fallback={<p role="status">{t('common.loading')}</p>}>
          <DraftConflictReview review={review}
            stale={context.latest !== review.latest || context.sequence !== review.sequence}
            onBack={() => setReview(undefined)}
            onApply={values => {
              const label = editor.apply(review, values);
              if (label) setOutcome({ label, sequence: context.sequence + (label === 'applied' ? 1 : 0) });
              setReview(undefined);
            }}
          />
        </Suspense>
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
