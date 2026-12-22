import { assign, or, setup, stateIn } from 'xstate';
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
  missingCustomer?: string;
};

type Event =
  | { type: 'SERVER' | 'READ' | 'ACK'; doc: Invoice }
  | { type: 'VALID' | 'INVALID'; sequence: number }
  | { type: 'APPLY'; revision: string; sequence: number }
  | { type: 'CUSTOMER_MISSING'; id: string }
  | { type: 'EDIT'; customer?: string }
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
const edit = { target: 'dirty', actions: 'changed' } as const;

export const editorMachine = setup({
  types: { context: {} as Context, events: {} as Event, input: {} as Target },
  actions: {
    changed: assign({ sequence: ({ context }) => context.sequence + 1 }),
    capture: assign({ submitted: ({ context }) => context.sequence }),
    accept: assign({
      base: ({ event }) => 'doc' in event ? event.doc : undefined,
      latest: undefined,
      unconfirmed: false,
    }),
    hold: assign({ latest: ({ event }) => 'doc' in event ? event.doc : undefined }),
    acknowledge: assign({ base: ({ event }) => 'doc' in event ? event.doc : undefined }),
    adopt: assign({ base: ({ context }) => context.latest, latest: undefined, unconfirmed: false }),
    uncertain: assign({ unconfirmed: true }),
    forget: assign({ base: undefined, latest: undefined }),
  },
  guards: {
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
  context: ({ input }) => ({ ...input, sequence: 0, submitted: 0, unconfirmed: false }),
  initial: 'loading',
  on: {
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
    dirty: { on: { EDIT: edit, SAVE: begin } },
    validating: {
      on: {
        EDIT: edit,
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
        REJECTED: [
          { guard: ({ context }) => !!context.latest, target: 'review' },
          { guard: 'laterEdit', target: 'dirty' },
          { target: 'invalid' },
        ],
        CONFLICT: 'reading',
        UNKNOWN: { target: 'reading', actions: 'uncertain' },
        EXHAUSTED: 'exhausted',
        OFFLINE: 'offline',
      },
    },
    customerMissing: {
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
    invalid: { on: { EDIT: edit } },
    offline: { on: { EDIT: edit, SAVE: begin } },
    reading: {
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
      on: {
        EDIT: { actions: 'changed' },
        DISCARD: { target: 'clean', actions: 'adopt' },
        APPLY: {
          guard: ({ context, event }) => context.sequence === event.sequence &&
            context.latest?.draftRevision === event.revision,
          target: 'dirty', actions: ['adopt', 'changed'],
        },
      },
    },
    closed: { on: { SERVER: {} } },
    missing: { on: { SERVER: {} } },
    unavailable: { on: { SERVER: {} } },
    exhausted: { on: { SERVER: {} } },
    retired: { type: 'final' },
  },
});
