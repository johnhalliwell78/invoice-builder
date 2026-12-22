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
  const autoHint = {
    off: editor.saving && context.automatic ? 'autoFinishing' : 'autoOff',
    checking: 'reading', on: 'autoOn', paused: 'autoPaused', failed: 'autoFailed', manual: 'autoManual',
  }[context.auto];
  const message = {
    customerMissing: context.docType === 'CREDIT_NOTE' ? 'creditCustomerMissing' : 'customerMissing',
    reading: 'reading', readFailed: 'readFailed', review: 'changed', closed: 'closed',
    missing: 'missing', exhausted: 'exhausted', invalid: 'invalid', offline: 'offline',
    unavailable: 'unavailable', dirty: '', saving: '', validating: '', loading: '', clean: '', retired: '',
  }[phase];

  return (
    <>
      {context.docType === 'INVOICE' && !editor.readOnly && (
        <div className="mb-2 flex max-w-4xl flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
          <label className="inline-flex items-center gap-2 font-medium">
            <input type="checkbox" className="size-4 accent-primary" disabled={!editor.canToggle}
              aria-describedby="autosave-hint" checked={context.auto === 'on' || context.auto === 'checking'}
              onChange={event => editor.toggleAuto(event.target.checked)} />
            {t('draftEditor.autosave')}
          </label>
          <span id="autosave-hint" aria-live="polite" className="text-muted-foreground">
            {t(`draftEditor.${autoHint}`)}
          </span>
        </div>
      )}
      <div ref={status} tabIndex={-1} role="status" className="mb-3 text-sm text-muted-foreground">
        {editor.saving ? t('common.saving') : outcome?.sequence === context.sequence &&
            (phase === 'clean' || phase === 'dirty') ? t(`draftEditor.${outcome.label}`) :
          phase === 'dirty' ? t('draftEditor.unsaved') :
            phase === 'clean' && context.automatic ? t('draftEditor.saved') : ''}
      </div>
      {message && (
        <div role="alert" className="mb-4 max-w-4xl space-y-2 rounded-md border p-3">
          {context.unconfirmed && <p>{t('draftEditor.unconfirmed')}</p>}
          <p>{t(`draftEditor.${message}`)}</p>
          {phase === 'unavailable' && (
            <Button variant="outline" onClick={() => window.location.reload()}>{t('draftEditor.reload')}</Button>
          )}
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
