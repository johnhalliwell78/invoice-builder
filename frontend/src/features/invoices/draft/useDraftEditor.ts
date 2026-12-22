import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { useActorRef, useSelector } from '@xstate/react';
import { isAxiosError } from 'axios';
import { ZodError } from 'zod';
import { useBlocker } from 'react-router-dom';
import type { UseFormReturn } from 'react-hook-form';
import type { SnapshotFrom } from 'xstate';

import { WritePausedError } from '@/api/client';
import { getInvoice } from '@/api/invoices';
import { useInvoice, useUpdateInvoice } from '@/hooks/useInvoices';
import { OfflineDraftError } from '@/hooks/useSessionMutation';
import { useAuthStore } from '@/store/authStore';
import type { DocType, Invoice, ProblemDetail } from '@/types/api';
import { equivalent } from './compare';
import { editorMachine } from './editorMachine';
import { fromInvoice, payloadFor, schema, type FormValues } from './values';

export interface Review {
  base: Invoice;
  latest: Invoice;
  sequence: number;
  mine: FormValues;
}

type Snapshot = SnapshotFrom<typeof editorMachine>;

function warn({ value, context }: Snapshot) {
  if (value === 'clean' || value === 'loading' || value === 'retired' || value === 'missing') return false;
  return context.sequence > 0 || value === 'saving' || value === 'validating' || context.unconfirmed;
}

function foreground() {
  return document.visibilityState === 'visible' && navigator.onLine && onlineManager.isOnline();
}

function accessFailure(error: unknown) {
  const status = isAxiosError(error) ? error.response?.status : undefined;
  if (status === 401 || status === 403) return 'RETIRE';
  if (status === 404) return 'MISSING';
}

export function useDraftEditor(
  id: string | undefined, docType: DocType, form: UseFormReturn<FormValues>,
  onSaved: (doc: Invoice, changed: boolean) => void,
) {
  const [session] = useState(() => useAuthStore.getState().session);
  const actor = useActorRef(editorMachine, { input: { id: id ?? '', docType } });
  const snapshot = useSelector(actor, state => state);
  const { value: phase, context } = snapshot;
  const { reset, getValues, trigger, subscribe } = form;
  const replacing = useRef(false);
  const replaceForm = useCallback((values: FormValues) => {
    // reset() can echo the most recent field name. Only user edits advance
    // the sequence. In particular, a reset must never schedule a new save.
    replacing.current = true;
    try {
      reset(values);
    } finally {
      replacing.current = false;
    }
  }, [reset]);
  const active = useRef(true);
  const current = useCallback(() => active.current && useAuthStore.getState().session === session &&
    actor.getSnapshot().value !== 'retired', [actor, session]);
  const cache = useQueryClient();
  const detail = useInvoice(id, { refetchOnMount: 'always', retry: false });
  const leaving = useRef(false);
  const update = useUpdateInvoice(id ?? '', () => {
    const state = actor.getSnapshot();
    return current() && !leaving.current && state.value === 'saving' &&
      (!state.context.automatic || (state.context.auto === 'on' && foreground()));
  });

  useLayoutEffect(() => {
    active.current = true;
    const unsubscribe = useAuthStore.subscribe(state => {
      if (state.session !== session) actor.send({ type: 'RETIRE' });
    });
    return () => {
      active.current = false;
      unsubscribe();
    };
  }, [actor, session]);

  const blocker = useBlocker(useCallback(() => !!id && current() && warn(actor.getSnapshot()), [actor, current, id]));
  useLayoutEffect(() => {
    leaving.current = blocker.state !== 'unblocked';
    if (leaving.current) actor.send({ type: 'PAUSE' });
  }, [actor, blocker.state]);

  useEffect(() => {
    if (!id || docType !== 'INVOICE') return;
    const pause = () => actor.send({ type: 'PAUSE' });
    const visibility = () => { if (!foreground()) pause(); };
    const unsubscribe = onlineManager.subscribe(online => { if (!online) pause(); });
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('offline', pause);
    window.addEventListener('pagehide', pause);
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('offline', pause);
      window.removeEventListener('pagehide', pause);
    };
  }, [id, docType, actor]);
  const atRisk = !!id && warn(snapshot);
  useEffect(() => {
    if (!atRisk) return;
    function onUnload(event: BeforeUnloadEvent) {
      if (!current() || !warn(actor.getSnapshot())) return;
      actor.send({ type: 'PAUSE' });
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [atRisk, actor, current]);

  // RHF emits an extra 'lineItems' event on mount and reset. Row buttons
  // report structural changes directly. Named leaf edits include product picks.
  useEffect(() => {
    if (!id) return;
    return subscribe({
      formState: { values: true },
      callback: ({ name, values }) => {
        if (!replacing.current && name && name !== 'lineItems' && current()) {
          actor.send({ type: 'EDIT', customer: name === 'customerId' ? values.customerId : undefined });
        }
      },
    });
  }, [actor, current, id, subscribe]);

  const { data, error, isFetchedAfterMount } = detail;
  useEffect(() => {
    if (!id || !isFetchedAfterMount || !current()) return;
    const failure = accessFailure(error);
    if (failure) {
      actor.send({ type: failure });
      return;
    }
    if (error instanceof ZodError) {
      actor.send({ type: 'UNAVAILABLE' });
      return;
    }
    if (!data || error) return;
    const previous = actor.getSnapshot().context.base;
    actor.send({ type: 'SERVER', doc: data });
    const next = actor.getSnapshot();
    if (next.value === 'clean' && next.context.base && next.context.base !== previous) {
      replaceForm(fromInvoice(next.context.base));
    }
  }, [id, isFetchedAfterMount, data, error, actor, current, replaceForm]);

  useEffect(() => {
    if (!current() || (!context.latest && phase !== 'missing')) return;
    // A competing save or an unconfirmed response bypasses mutation success.
    // Refetch the list on its next mount, including after accepting without PUT.
    void cache.invalidateQueries({ queryKey: ['invoices', 'list'], refetchType: 'none' });
  }, [cache, context.latest, current, phase]);

  // A conflict or lost write reply gets a distinct, cancellable authenticated GET.
  // An existing query result (including a matching value) cannot confirm a write.
  useEffect(() => {
    if (!id || phase !== 'reading' || !current()) return;
    const controller = new AbortController();
    void getInvoice(id, controller.signal).then(
      doc => {
        if (!controller.signal.aborted && current()) actor.send({ type: 'READ', doc });
      },
      err => {
        if (!controller.signal.aborted && current()) actor.send({ type: accessFailure(err) ?? 'READ_FAILED' });
      },
    );
    return () => controller.abort();
  }, [actor, current, phase, id]);

  // A hidden tab or offline period may have outlived the draft it saw.
  // Only an explicit opt-in starts this GET, never visibility or reconnect.
  const checkingBase = context.auto === 'checking';
  useEffect(() => {
    if (!id || !checkingBase || !current()) return;
    if (!foreground() || leaving.current) {
      actor.send({ type: 'PAUSE' });
      return;
    }
    const controller = new AbortController();
    void getInvoice(id, controller.signal).then(
      doc => {
        if (!controller.signal.aborted && current()) {
          if (foreground() && !leaving.current) actor.send({ type: 'CHECKED', doc });
          else actor.send({ type: 'PAUSE' });
        }
      },
      err => {
        if (!controller.signal.aborted && current()) actor.send({ type: accessFailure(err) ?? 'CHECK_FAILED' });
      },
    );
    return () => controller.abort();
  }, [actor, current, checkingBase, id]);

  async function save(automatic = false) {
    if (!id || !current() || leaving.current) return;
    const before = actor.getSnapshot();
    if (automatic) {
      if (before.value !== 'validating' || !before.context.automatic) return;
      if (!foreground()) {
        actor.send({ type: 'PAUSE' });
        return;
      }
    } else if (!before.can({ type: 'SAVE' })) return;
    const { base, sequence } = before.context;
    if (!base) return;
    // Capture the body and precondition together before yielding for validation.
    const parsed = schema.safeParse(getValues());
    if (!automatic && before.value === 'clean' && parsed.success && equivalent(parsed.data, fromInvoice(base))) {
      // Exiting an already acknowledged draft must not increment its revision
      // or create another audit entry.
      onSaved(base, false);
      return;
    }
    if (!automatic) actor.send({ type: 'SAVE' });
    const valid = await trigger(undefined, { shouldFocus: !automatic });
    if (!current()) return;
    const checking = actor.getSnapshot();
    if (checking.value !== 'validating' || checking.context.sequence !== sequence ||
        checking.context.automatic !== automatic) return;
    if (automatic && (!foreground() || leaving.current)) {
      actor.send({ type: 'PAUSE' });
      return;
    }
    if (!valid || !parsed.success) {
      actor.send({ type: 'INVALID', sequence });
      return;
    }
    if (automatic && equivalent(parsed.data, fromInvoice(base))) {
      actor.send({ type: 'UNCHANGED', sequence });
      return;
    }
    actor.send({ type: 'VALID', sequence });
    const payload = payloadFor(parsed.data, docType, base);
    let doc: Invoice;
    try {
      doc = await update.mutateAsync({ draftRevision: base.draftRevision, payload });
    } catch (err) {
      if (!current()) return;
      const failure = accessFailure(err);
      const response = isAxiosError<ProblemDetail>(err) ? err.response : undefined;
      if (err instanceof WritePausedError) {
        actor.send({ type: 'NOT_SENT' });
      } else if (response?.data?.code === 'CUSTOMER_NOT_FOUND') {
        if (getValues().customerId === payload.customerId) {
          actor.send({ type: 'CUSTOMER_MISSING', id: payload.customerId });
        } else actor.send({ type: 'REJECTED' });
      } else if (failure) actor.send({ type: failure });
      else if (err instanceof OfflineDraftError) actor.send({ type: 'OFFLINE' });
      else if (response?.data?.code === 'INVALID_DRAFT_REVISION') actor.send({ type: 'UNAVAILABLE' });
      else if (response?.data?.code === 'DRAFT_REVISION_EXHAUSTED') actor.send({ type: 'EXHAUSTED' });
      else if (response?.status === 409) actor.send({ type: 'CONFLICT' });
      else if (response && response.status >= 400 && response.status < 500 && response.status !== 408) {
        actor.send({ type: 'REJECTED' });
      } else actor.send({ type: 'UNKNOWN' });
      return;
    }
    if (!current() || actor.getSnapshot().value !== 'saving') return;
    actor.send({ type: 'ACK', doc });
    if (!automatic && actor.getSnapshot().value === 'clean' && !leaving.current) onSaved(doc, true);
  }

  const runAutomaticSave = useEffectEvent(() => { void save(true); });
  useEffect(() => {
    if (phase === 'validating' && context.automatic) runAutomaticSave();
    // The React 19.2 Effect Event reads current form values without restarting validation on render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, context.automatic, context.submitted]);

  function beginReview(): Review | undefined {
    const state = actor.getSnapshot();
    const { base, latest, sequence } = state.context;
    if (!current() || state.value !== 'review' || !base || !latest) return;
    const parsed = schema.safeParse(getValues());
    if (!parsed.success) {
      void trigger(undefined, { shouldFocus: true });
      return;
    }
    return { base, latest, sequence, mine: parsed.data };
  }

  function apply(review: Review, values: FormValues) {
    const state = actor.getSnapshot();
    if (!current() || state.value !== 'review' || state.context.latest !== review.latest ||
        state.context.base !== review.base || state.context.sequence !== review.sequence) return;
    const { latest } = review;
    if (docType === 'CREDIT_NOTE' && (values.customerId !== latest.customerId ||
        values.currency !== latest.currency)) return;
    if (equivalent(values, fromInvoice(latest))) {
      discard();
      return 'accepted' as const;
    }
    actor.send({ type: 'APPLY', revision: latest.draftRevision, sequence: review.sequence });
    replaceForm(values);
    return 'applied' as const;
  }

  function discard() {
    if (!current() || actor.getSnapshot().value !== 'review') return;
    actor.send({ type: 'DISCARD' });
    replaceForm(fromInvoice(actor.getSnapshot().context.base!));
  }

  return {
    phase, context, blocker, save: () => save(), discard, apply, beginReview,
    canToggle: snapshot.can({ type: 'ENABLE' }) || snapshot.can({ type: 'DISABLE' }),
    toggleAuto: (enabled: boolean) => {
      if (current() && !leaving.current) actor.send({ type: enabled ? 'ENABLE' : 'DISABLE' });
    },
    rowsChanged: () => { if (id && current()) actor.send({ type: 'EDIT' }); },
    readOnly: phase === 'closed' || phase === 'exhausted' || phase === 'unavailable',
    loading: phase === 'loading' && !detail.isError,
    retry: () => {
      if (phase === 'readFailed') actor.send({ type: 'RETRY' });
      else void detail.refetch();
    },
    canSave: snapshot.can({ type: 'SAVE' }),
    saving: phase === 'saving' || phase === 'validating',
  };
}
