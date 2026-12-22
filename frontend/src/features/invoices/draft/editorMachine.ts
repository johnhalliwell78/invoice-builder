import { and, assign, cancel, enqueueActions, not, or, setup, stateIn } from 'xstate';
import { editableDetail } from './values';
import { revision } from '@/lib/draftRevision';
import type { DocType, Invoice } from '@/types/api';

type Target = { id: string; docType: DocType };
type Context = Target & {
  // Immutable accepted and competing server snapshots. Form values stay in RHF.
  base?: Invoice;
  latest?: Invoice;
  sequence: number;
  submitted: number;
  unconfirmed: boolean;
  auto: 'off' | 'checking' | 'on' | 'paused' | 'failed' | 'manual';
  automatic: boolean;
  missingCustomer?: string;
};

type Event =
  | { type: 'SERVER' | 'READ' | 'ACK' | 'CHECKED'; doc: Invoice }
  | { type: 'VALID' | 'INVALID' | 'UNCHANGED'; sequence: number }
  | { type: 'APPLY'; revision: string; sequence: number }
  | { type: 'CUSTOMER_MISSING'; id: string }
  | { type: 'EDIT'; customer?: string }
  | { type: 'ENABLE' | 'DISABLE' | 'PAUSE' | 'CHECK_FAILED' | 'QUIET' | 'NOT_SENT' }
  | { type: 'UNAVAILABLE' | 'SAVE' | 'DISCARD' | 'REJECTED' | 'CONFLICT' | 'UNKNOWN'
      | 'READ_FAILED' | 'RETRY' | 'OFFLINE' | 'MISSING' | 'EXHAUSTED' | 'RETIRE' };

function valid(context: Context, doc: Invoice) {
  const base = context.base;
  return !!doc && doc.id === context.id && doc.docType === context.docType &&
    revision.safeParse(doc.draftRevision).success && editableDetail.safeParse(doc).success &&
    typeof doc.status === 'string' && (!base || base.invoiceNumber === doc.invoiceNumber) &&
    (doc.docType !== 'CREDIT_NOTE' || (!!doc.creditedInvoiceId && (!base ||
      (base.creditedInvoiceId === doc.creditedInvoiceId && base.currency === doc.currency &&
        base.customerId === doc.customerId))));
}

function older(context: Context, doc: Invoice) {
  const known = context.latest ?? context.base;
  return !!known && BigInt(doc.draftRevision) < BigInt(known.draftRevision);
}

const begin = { target: 'validating', actions: 'capture' } as const;
const edit = { target: 'dirty', reenter: true, actions: 'changed' } as const;

export const editorMachine = setup({
  types: { context: {} as Context, events: {} as Event, input: {} as Target },
  actions: {
    changed: assign({ sequence: ({ context }) => context.sequence + 1 }),
    capture: assign({
      submitted: ({ context }) => context.sequence,
      automatic: ({ event }) => event.type === 'QUIET',
      auto: ({ context }) => context.auto === 'checking' ? 'off' : context.auto,
    }),
    stopTimer: cancel('quiet'),
    arm: enqueueActions(({ context, enqueue }) => {
      if (context.auto === 'on') enqueue.raise({ type: 'QUIET' }, { delay: 2000, id: 'quiet' });
    }),
    enable: assign({ auto: 'on' }),
    disable: assign({ auto: 'off' }),
    pause: assign({
      auto: ({ context }) => context.auto === 'on' || context.auto === 'checking' ? 'paused' : context.auto,
    }),
    manual: assign({ auto: 'manual' }),
    accept: assign({
      base: ({ event }) => 'doc' in event ? event.doc : undefined,
      latest: undefined,
      unconfirmed: false,
      auto: ({ context }) => context.auto === 'manual' ? 'off' : context.auto,
    }),
    hold: assign({ latest: ({ event }) => 'doc' in event ? event.doc : undefined }),
    acknowledge: assign({ base: ({ event }) => 'doc' in event ? event.doc : undefined }),
    adopt: assign({ base: ({ context }) => context.latest, latest: undefined, unconfirmed: false }),
    uncertain: assign({ unconfirmed: true }),
    forget: assign({ base: undefined, latest: undefined, auto: 'off' }),
  },
  guards: {
    eligible: ({ context }) => !!context.id && context.docType === 'INVOICE' &&
      !!context.base && !['on', 'checking', 'manual'].includes(context.auto),
    checking: ({ context }) => context.auto === 'checking',
    active: ({ context }) => context.auto === 'on' || context.auto === 'checking',
    automatic: ({ context }) => context.automatic,
    malformed: ({ context, event }) => !('doc' in event) || !valid(context, event.doc),
    stale: ({ context, event }) => 'doc' in event && older(context, event.doc),
    closed: ({ event }) => 'doc' in event && event.doc.status !== 'DRAFT',
    same: ({ context, event }) => 'doc' in event &&
      event.doc.draftRevision === (context.latest ?? context.base)?.draftRevision,
    current: ({ context, event }) => 'sequence' in event && event.sequence === context.sequence,
    laterEdit: ({ context }) => context.submitted !== context.sequence,
  },
}).createMachine({
  id: 'draft',
  context: ({ input }) => ({ ...input, sequence: 0, submitted: 0, unconfirmed: false, auto: 'off', automatic: false }),
  initial: 'loading',
  on: {
    ENABLE: {
      guard: and(['eligible', or([stateIn('clean'), stateIn('dirty')])]),
      actions: assign({ auto: 'checking' }),
    },
    // Re-engagement always checks a fresh private snapshot. A competing edit
    // must be reviewed even if the user has just opted back in.
    CHECKED: [
      { guard: not('checking') },
      { guard: 'malformed', target: '.unavailable' },
      { guard: 'stale', actions: assign({ auto: 'failed' }) },
      { guard: 'closed', target: '.closed', actions: 'hold' },
      { guard: not('same'), target: '.review', actions: 'hold' },
      { guard: stateIn('dirty'), target: '.dirty', actions: 'enable' },
      { actions: 'enable' },
    ],
    CHECK_FAILED: { guard: 'checking', actions: assign({ auto: 'failed' }) },
    DISABLE: { guard: 'active', actions: ['stopTimer', 'disable'] },
    PAUSE: { guard: 'active', actions: ['stopTimer', 'pause'] },
    RETIRE: { target: '.retired', actions: 'forget' },
    UNAVAILABLE: { target: '.unavailable' },
    MISSING: { target: '.missing', actions: 'forget' },
    SERVER: [
      { guard: 'malformed', target: '.unavailable' },
      { guard: 'stale' },
      { guard: 'closed', target: '.closed', actions: 'hold' },
      { guard: 'same' },
      { guard: or([stateIn('loading'), stateIn('clean')]), target: '.clean', actions: 'accept' },
      // A background query may observe our own commit before the PUT reply.
      { guard: or([stateIn('saving'), stateIn('reading'), stateIn('readFailed')]), actions: 'hold' },
      { target: '.review', actions: 'hold' },
    ],
  },
  states: {
    loading: {},
    clean: { on: { EDIT: edit, SAVE: begin } },
    dirty: {
      entry: 'arm',
      exit: 'stopTimer',
      on: {
        EDIT: edit, SAVE: begin,
        QUIET: { ...begin, guard: ({ context }) => context.auto === 'on' },
      },
    },
    validating: {
      on: {
        EDIT: edit,
        DISABLE: { guard: 'automatic', target: 'dirty', actions: 'disable' },
        PAUSE: { guard: 'automatic', target: 'dirty', actions: 'pause' },
        UNCHANGED: { guard: and(['current', 'automatic']), target: 'clean' },
        VALID: { guard: 'current', target: 'saving' },
        INVALID: { guard: 'current', target: 'invalid' },
        OFFLINE: 'offline',
      },
    },
    saving: {
      on: {
        EDIT: { actions: 'changed' },
        ACK: [
          {
            guard: ({ context, event }) => !valid(context, event.doc) || event.doc.status !== 'DRAFT' ||
              BigInt(event.doc.draftRevision) !== BigInt(context.base!.draftRevision) + 1n,
            target: 'reading', actions: 'uncertain',
          },
          { guard: 'stale', target: 'review', actions: 'acknowledge' },
          { guard: 'laterEdit', target: 'dirty', actions: 'accept' },
          { target: 'clean', actions: 'accept' },
        ],
        CUSTOMER_MISSING: {
          target: 'customerMissing',
          actions: assign({ missingCustomer: ({ event }) => event.id }),
        },
        NOT_SENT: [
          { guard: ({ context }) => !!context.latest, target: 'review' },
          { target: 'dirty', actions: 'pause' },
        ],
        REJECTED: [
          { guard: ({ context }) => !!context.latest, target: 'review' },
          { guard: 'laterEdit', target: 'dirty', actions: 'pause' },
          { target: 'invalid' },
        ],
        CONFLICT: 'reading',
        UNKNOWN: { target: 'reading', actions: 'uncertain' },
        EXHAUSTED: 'exhausted',
        OFFLINE: 'offline',
      },
    },
    customerMissing: {
      entry: 'pause',
      on: {
        EDIT: [
          {
            guard: ({ context, event }) => context.docType !== 'CREDIT_NOTE' &&
              !!event.customer && event.customer !== context.missingCustomer,
            ...edit,
          },
          { actions: 'changed' },
        ],
      },
    },
    invalid: { entry: 'pause', on: { EDIT: edit } },
    offline: { entry: 'pause', on: { EDIT: edit, SAVE: begin } },
    reading: {
      entry: 'manual',
      on: {
        EDIT: { actions: 'changed' },
        READ_FAILED: 'readFailed',
        READ: [
          { guard: 'malformed', target: 'readFailed' },
          { guard: 'stale', target: 'readFailed' },
          { guard: 'closed', target: 'closed', actions: 'hold' },
          {
            guard: ({ context, event }) => !context.unconfirmed &&
              context.base?.draftRevision === event.doc.draftRevision,
            target: 'readFailed',
          },
          { target: 'review', actions: 'hold' },
        ],
      },
    },
    readFailed: { on: { EDIT: { actions: 'changed' }, RETRY: 'reading' } },
    review: {
      entry: 'manual',
      on: {
        EDIT: { actions: 'changed' },
        DISCARD: { target: 'clean', actions: ['adopt', 'disable'] },
        APPLY: {
          guard: ({ context, event }) => context.sequence === event.sequence &&
            context.latest?.draftRevision === event.revision,
          target: 'dirty', actions: ['adopt', 'changed'],
        },
      },
    },
    closed: { entry: 'disable', on: { SERVER: {} } },
    missing: { on: { SERVER: {} } },
    unavailable: { entry: 'disable', on: { SERVER: {} } },
    exhausted: { entry: 'disable', on: { SERVER: {} } },
    retired: { type: 'final' },
  },
});
