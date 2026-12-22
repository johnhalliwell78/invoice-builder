import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createActor } from 'xstate';
import { draft } from '@/test/drafts';
import { editorMachine } from './editorMachine';

function editor() {
  const actor = createActor(editorMachine, { input: { id: 'i1', docType: 'INVOICE' } }).start();
  actor.send({ type: 'SERVER', doc: draft() });
  actor.send({ type: 'EDIT' });
  return actor;
}

function pending() {
  const actor = editor();
  actor.send({ type: 'SAVE' });
  actor.send({ type: 'VALID', sequence: 1 });
  expect(actor.getSnapshot().value).toBe('saving');
  return actor;
}

describe('draft lifecycle', () => {
  it('dismisses an obsolete validation and accepts only one submission', () => {
    const actor = editor();
    actor.send({ type: 'SAVE' });
    actor.send({ type: 'EDIT' });
    actor.send({ type: 'SAVE' });
    actor.send({ type: 'VALID', sequence: 1 });
    expect(actor.getSnapshot().value).toBe('validating');
    actor.send({ type: 'VALID', sequence: 2 });
    actor.send({ type: 'SAVE' });
    expect(actor.getSnapshot().value).toBe('saving');
    expect(actor.getSnapshot().context.submitted).toBe(2);
  });

  it('keeps typing after a save and ignores a stale snapshot, even beyond safe JS integers', () => {
    const actor = pending();
    actor.send({ type: 'EDIT' });
    actor.send({ type: 'ACK', doc: draft('1') });
    expect(actor.getSnapshot().value).toBe('dirty');
    actor.send({ type: 'SERVER', doc: draft('0') });
    expect(actor.getSnapshot().context.base?.draftRevision).toBe('1');
    actor.send({ type: 'SERVER', doc: draft('9007199254740993') });
    actor.send({ type: 'SERVER', doc: draft('9007199254740992') });
    expect(actor.getSnapshot().context.latest?.draftRevision).toBe('9007199254740993');
    expect(actor.getSnapshot().value).toBe('review');
    actor.send({ type: 'DISCARD' });
    expect(actor.getSnapshot().context.base?.draftRevision).toBe('9007199254740993');
  });

  it.each([['1', 'clean'], ['2', 'review']] as const)(
    'holds GET revision %s until the write is acknowledged',
    (revision, outcome) => {
      const actor = pending();
      actor.send({ type: 'SERVER', doc: draft(revision) });
      expect(actor.getSnapshot().value).toBe('saving');
      actor.send({ type: 'ACK', doc: draft('1') });
      expect(actor.getSnapshot().value).toBe(outcome);
      expect(actor.getSnapshot().context.base?.draftRevision).toBe('1');
    },
  );

  it('treats a lost response as unconfirmed even if a GET matches', () => {
    const actor = pending();
    actor.send({ type: 'UNKNOWN' });
    actor.send({ type: 'READ_FAILED' });
    actor.send({ type: 'SAVE' });
    expect(actor.getSnapshot().value).toBe('readFailed');
    actor.send({ type: 'RETRY' });
    actor.send({ type: 'READ', doc: draft() });
    expect(actor.getSnapshot().context.unconfirmed).toBe(true);
    expect(actor.getSnapshot().value).toBe('review');
  });

  it.each(['0', '2', '', '01', '9223372036854775808'])('rejects a malformed or unexpected acknowledgement %s', revision => {
    const actor = pending();
    actor.send({ type: 'ACK', doc: draft(revision) });
    expect(actor.getSnapshot().value).toBe('reading');
    expect(actor.getSnapshot().context.unconfirmed).toBe(true);
    expect(actor.getSnapshot().context.base?.draftRevision).toBe('0');
  });

  it('never silently accepts a stale read or permits a repeat write in review', () => {
    const actor = pending();
    actor.send({ type: 'CONFLICT' });
    actor.send({ type: 'READ', doc: draft('0') });
    expect(actor.getSnapshot().value).toBe('readFailed');
    actor.send({ type: 'RETRY' });
    actor.send({ type: 'READ', doc: draft('1') });
    actor.send({ type: 'SAVE' });
    expect(actor.getSnapshot().value).toBe('review');
    expect(actor.getSnapshot().context.base?.draftRevision).toBe('0');
  });

  it.each(['INVALID', 'REJECTED'] as const)('requires a new edit after %s', type => {
    const actor = editor();
    actor.send({ type: 'SAVE' });
    if (type === 'REJECTED') actor.send({ type: 'VALID', sequence: 1 });
    actor.send({ type, sequence: 1 });
    actor.send({ type: 'SAVE' });
    expect(actor.getSnapshot().value).toBe('invalid');
    actor.send({ type: 'EDIT' });
    expect(actor.getSnapshot().value).toBe('dirty');
  });

  it('an equal-revision close beats a delayed draft read and an old acknowledgement', () => {
    const actor = pending();
    actor.send({ type: 'SERVER', doc: draft('0', { status: 'SENT' }) });
    actor.send({ type: 'SERVER', doc: draft('0') });
    actor.send({ type: 'ACK', doc: draft('1') });
    expect(actor.getSnapshot().value).toBe('closed');
  });

  it('retires the entire editor and ignores late replies', () => {
    const actor = pending();
    actor.send({ type: 'RETIRE' });
    actor.send({ type: 'ACK', doc: draft('1') });
    actor.send({ type: 'SERVER', doc: draft('2') });
    expect(actor.getSnapshot().value).toBe('retired');
    expect(actor.getSnapshot().context.base).toBeUndefined();
  });
});

it.each([{ issueDate: undefined }, { lineItems: [{ ...draft().lineItems[0], description: undefined }] }])(
  'requires a read when fields are missing in a successful PUT',
  missing => {
    const actor = pending();
    const doc = { ...draft('1'), ...missing } as unknown as ReturnType<typeof draft>;
    actor.send({ type: 'ACK', doc });
    expect(actor.getSnapshot().value).toBe('reading');
    expect(actor.getSnapshot().context.unconfirmed).toBe(true);
  },
);

// A small reducer is the fallback reference for the delayed response spike.
// It deliberately knows nothing about actor transitions or server objects.
it.each([false, true])('agrees with the reducer on a delayed save (later edit %s)', later => {
  type Step = 'edit' | 'start' | 'acknowledge';
  type Model = { changes: number; inFlight?: number; dirty: boolean };
  function reduce(model: Model, step: Step): Model {
    switch (step) {
      case 'edit': return { ...model, changes: model.changes + 1, dirty: true };
      case 'start': return { ...model, inFlight: model.changes };
      case 'acknowledge': return { changes: model.changes, dirty: model.changes !== model.inFlight };
    }
  }
  const steps: Step[] = ['edit', 'start'];
  const actor = pending();
  if (later) {
    steps.push('edit');
    actor.send({ type: 'EDIT' });
  }
  steps.push('acknowledge');
  actor.send({ type: 'ACK', doc: draft('1') });
  const reference = steps.reduce(reduce, { changes: 0, dirty: false });
  expect(actor.getSnapshot().context.sequence).toBe(reference.changes);
  expect(actor.getSnapshot().value).toBe(reference.dirty ? 'dirty' : 'clean');
});

describe('opt-in draft autosave', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function enabled() {
    const actor = editor();
    expect(vi.getTimerCount()).toBe(0);
    actor.send({ type: 'ENABLE' });
    expect(actor.getSnapshot().context.auto).toBe('checking');
    vi.advanceTimersByTime(3000);
    expect(actor.getSnapshot().value).toBe('dirty');
    actor.send({ type: 'CHECKED', doc: draft() });
    expect(actor.getSnapshot().context.auto).toBe('on');
    return actor;
  }

  it('requires a full quiet period after the last of ten edits and coalesces typing during a PUT', () => {
    const actor = enabled();
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(100);
      actor.send({ type: 'EDIT' });
    }
    vi.advanceTimersByTime(1999);
    expect(actor.getSnapshot().value).toBe('dirty');
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(actor.getSnapshot().value).toBe('validating');
    expect(actor.getSnapshot().context).toMatchObject({ submitted: 11, automatic: true });
    actor.send({ type: 'VALID', sequence: 11 });
    for (let i = 0; i < 10; i++) {
      actor.send({ type: 'EDIT' });
      vi.advanceTimersByTime(3000);
      expect(actor.getSnapshot().value).toBe('saving');
      expect(vi.getTimerCount()).toBe(0);
    }
    actor.send({ type: 'ACK', doc: draft('1') });
    vi.advanceTimersByTime(2000);
    expect(actor.getSnapshot().value).toBe('validating');
    expect(actor.getSnapshot().context).toMatchObject({ submitted: 21, base: { draftRevision: '1' } });
    actor.send({ type: 'VALID', sequence: 21 });
    actor.send({ type: 'ACK', doc: draft('2') });
    vi.advanceTimersByTime(4000);
    expect(actor.getSnapshot().value).toBe('clean');
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['SAVE', 'RETIRE', 'PAUSE', 'DISABLE'] as const)('cancels quiet time on %s', type => {
    const actor = enabled();
    vi.advanceTimersByTime(1999);
    actor.send({ type });
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(2001);
    expect(actor.getSnapshot().context.automatic).toBe(false);
    expect(actor.getSnapshot().value).toBe(type === 'SAVE' ? 'validating' : type === 'RETIRE' ? 'retired' : 'dirty');
  });

  it('invalidates a validation on further input and pauses after a rejected one', () => {
    const actor = enabled();
    vi.advanceTimersByTime(2000);
    actor.send({ type: 'EDIT' });
    actor.send({ type: 'VALID', sequence: 1 });
    expect(actor.getSnapshot().value).toBe('dirty');
    vi.advanceTimersByTime(2000);
    actor.send({ type: 'INVALID', sequence: 2 });
    expect(actor.getSnapshot().value).toBe('invalid');
    expect(actor.getSnapshot().context.auto).toBe('paused');
    actor.send({ type: 'EDIT' });
    vi.advanceTimersByTime(3000);
    expect(actor.getSnapshot().value).toBe('dirty');
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['ESTIMATE', 'CREDIT_NOTE', 'INVOICE'] as const)('excludes nonstandard or new %s', docType => {
    const id = docType === 'INVOICE' ? '' : 'i1';
    const actor = createActor(editorMachine, { input: { id, docType } }).start();
    actor.send({ type: 'SERVER', doc: draft('0', { id, docType, creditedInvoiceId: 'source' }) });
    actor.send({ type: 'EDIT' });
    expect(actor.getSnapshot().value).toBe('dirty');
    expect(actor.getSnapshot().can({ type: 'ENABLE' })).toBe(false);
    actor.send({ type: 'ENABLE' });
    vi.advanceTimersByTime(4000);
    expect(actor.getSnapshot().context.auto).toBe('off');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps a resolved conflict manual until an explicit save has been acknowledged', () => {
    const actor = enabled();
    actor.send({ type: 'SERVER', doc: draft('1') });
    expect(vi.getTimerCount()).toBe(0);
    actor.send({ type: 'APPLY', revision: '1', sequence: 1 });
    expect(actor.getSnapshot().can({ type: 'ENABLE' })).toBe(false);
    vi.advanceTimersByTime(3000);
    expect(actor.getSnapshot().value).toBe('dirty');
    actor.send({ type: 'SAVE' });
    actor.send({ type: 'VALID', sequence: 2 });
    actor.send({ type: 'ACK', doc: draft('2') });
    expect(actor.getSnapshot().can({ type: 'ENABLE' })).toBe(true);
    expect(actor.getSnapshot().context.auto).toBe('off');
  });

  it.each(['PAUSE', 'DISABLE'] as const)('drops quiet validation on %s and ignores its delayed result', type => {
    const actor = enabled();
    vi.advanceTimersByTime(2000);
    actor.send({ type });
    actor.send({ type: 'VALID', sequence: 1 });
    vi.advanceTimersByTime(5000);
    expect(actor.getSnapshot().value).toBe('dirty');
    expect(actor.getSnapshot().can({ type: 'SAVE' })).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not unlock the timer with a stale opt-in read', () => {
    const actor = pending();
    actor.send({ type: 'ACK', doc: draft('1') });
    actor.send({ type: 'EDIT' });
    actor.send({ type: 'ENABLE' });
    actor.send({ type: 'CHECKED', doc: draft() });
    expect(actor.getSnapshot().context.auto).toBe('failed');
    expect(actor.getSnapshot().context.base?.draftRevision).toBe('1');
    expect(vi.getTimerCount()).toBe(0);
    actor.send({ type: 'ENABLE' });
    actor.send({ type: 'CHECKED', doc: draft('1', { status: 'SENT' }) });
    expect(actor.getSnapshot().value).toBe('closed');
    expect(actor.getSnapshot().can({ type: 'ENABLE' })).toBe(false);
  });

  it('keeps newer input manual after a rejection and never retries a lost reply', () => {
    const actor = enabled();
    vi.advanceTimersByTime(2000);
    actor.send({ type: 'VALID', sequence: 1 });
    actor.send({ type: 'EDIT' });
    actor.send({ type: 'REJECTED' });
    vi.advanceTimersByTime(4000);
    expect(actor.getSnapshot().value).toBe('dirty');
    expect(actor.getSnapshot().context.auto).toBe('paused');
    actor.send({ type: 'ENABLE' });
    actor.send({ type: 'CHECKED', doc: draft() });
    vi.advanceTimersByTime(2000);
    actor.send({ type: 'VALID', sequence: 2 });
    actor.send({ type: 'UNKNOWN' });
    actor.send({ type: 'READ', doc: draft('1') });
    actor.send({ type: 'ENABLE' });
    vi.advanceTimersByTime(5000);
    expect(actor.getSnapshot().value).toBe('review');
    expect(actor.getSnapshot().context.auto).toBe('manual');
  });
});
