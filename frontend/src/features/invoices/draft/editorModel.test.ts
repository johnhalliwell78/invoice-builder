import * as fc from 'fast-check';
import { expect, it } from 'vitest';
import { createActor, type EventFrom } from 'xstate';
import { getShortestPaths } from 'xstate/graph';
import { draft } from '@/test/drafts';
import { editorMachine } from './editorMachine';

const input = { id: 'i1', docType: 'INVOICE' } as const;
const row = (revision: number) => draft(String(revision), { notes: 'snapshot ' + revision });
const newEditor = (revision: number) => {
  const actor = createActor(editorMachine, { input }).start();
  actor.send({ type: 'SERVER', doc: row(revision) });
  return actor;
};

const steps = [
  'edit', 'save', 'save', 'commit', 'reply', 'reject', 'lose', 'compete', 'get', 'lateGet',
  'accept', 'apply', 'logout', 'login', 'edit', 'reply', 'get',
] as const;
type Step = (typeof steps)[number];

// A server, a form input counter and a controlled response queue. The oracle
// never inspects the actor to decide whether a write is legal or what won.
function run(trace: readonly Step[]) {
  let server = 0;
  let accepted = 0;
  let latest: number | undefined;
  let inputVersion = 0;
  let dirty = false;
  let invalid = false;
  let signedIn = true;
  let pending: { base: number; input: number; committed?: number } | undefined;
  let expectedDispatches = 0;
  let dispatches = 0;
  let actor = newEditor(0);
  let previous = 'clean';
  function observe() {
    actor.subscribe(state => {
      if (state.value === 'saving' && previous !== 'saving') dispatches++;
      previous = state.value;
    });
  }
  observe();

  for (const event of trace) {
    if (event === 'logout' && signedIn) {
      actor.send({ type: 'RETIRE' });
      signedIn = false;
      pending = undefined;
    } else if (!signedIn) {
      // A retired owner has no new effects. Late callbacks are ignored. A
      // fresh identity gets a new actor, even for the same document ID.
      expect(actor.getSnapshot().status).toBe('done');
      expect(actor.getSnapshot().can({ type: 'SAVE' })).toBe(false);
      expect(actor.getSnapshot().value).toBe('retired');
      expect(actor.getSnapshot().context.base).toBeUndefined();
      if (event === 'login') {
        signedIn = true;
        inputVersion = 0;
        accepted = server;
        latest = undefined;
        dirty = invalid = false;
        actor = newEditor(server);
        previous = 'clean';
        observe();
      }
    } else if (event === 'edit') {
      actor.send({ type: 'EDIT' });
      inputVersion++;
      dirty = true;
      invalid = false;
    } else if (event === 'save') {
      if (!pending && latest === undefined && !invalid) {
        pending = { base: accepted, input: inputVersion };
        expectedDispatches++;
      }
      actor.send({ type: 'SAVE' });
      actor.send({ type: 'VALID', sequence: inputVersion });
    } else if (event === 'compete') {
      server++;
    } else if (event === 'lateGet') {
      actor.send({ type: 'SERVER', doc: row(Math.max(0, accepted - 1)) });
    } else if (event === 'get') {
      actor.send({ type: 'SERVER', doc: row(server) });
      if (server > accepted) {
        if (dirty || pending || invalid || latest !== undefined) latest = server;
        else accepted = server;
      }
    } else if ((event === 'accept' || event === 'apply') && !pending && latest !== undefined) {
      if (event === 'accept') {
        actor.send({ type: 'DISCARD' });
        dirty = false;
      } else {
        actor.send({ type: 'APPLY', revision: String(latest), sequence: inputVersion });
        inputVersion++;
        dirty = true;
      }
      accepted = latest;
      invalid = false;
      latest = undefined;
    } else if (pending) {
      if (event === 'commit' && server === pending.base) {
        // A commit may be visible to GET before its HTTP response arrives.
        pending.committed = ++server;
      } else if (event === 'reject' && pending.committed === undefined) {
        actor.send({ type: 'REJECTED' });
        invalid = inputVersion === pending.input && latest === undefined;
        dirty = true;
        pending = undefined;
      } else if (event === 'reply' || event === 'lose') {
        if (event === 'lose' || (pending.committed === undefined && server !== pending.base)) {
          actor.send({ type: event === 'lose' ? 'UNKNOWN' : 'CONFLICT' });
          actor.send({ type: 'READ', doc: row(server) });
          latest = server;
        } else {
          accepted = pending.committed ?? ++server;
          actor.send({ type: 'ACK', doc: row(accepted) });
          if (latest === accepted) latest = undefined;
          dirty = inputVersion > pending.input;
        }
        pending = undefined;
      }
    }

    expect(dispatches).toBe(expectedDispatches);
    if (!signedIn) continue;
    const snapshot = actor.getSnapshot();
    expect(snapshot.context.base?.draftRevision).toBe(String(accepted));
    expect(snapshot.context.latest?.draftRevision).toBe(latest?.toString());
    expect(snapshot.context.sequence).toBe(inputVersion);
    expect(snapshot.value === 'saving').toBe(!!pending);
    expect(snapshot.can({ type: 'SAVE' })).toBe(!pending && latest === undefined && !invalid);
    expect(snapshot.value === 'clean').toBe(!pending && latest === undefined && !dirty && !invalid);
    if (pending) expect(snapshot.context.submitted).toBe(pending.input);
  }
  actor.stop();
}

it('agrees with an independent server model across 400 reproducible traces', () => {
  fc.assert(fc.property(fc.array(fc.constantFrom(...steps), { minLength: 5, maxLength: 25 }), run),
    { seed: 721007, numRuns: 400 });
});

it('retains the last typed value when a second writer commits before our delayed acknowledgement', () => {
  run(['edit', 'save', 'commit', 'get', 'edit', 'compete', 'get', 'lateGet', 'save', 'reply',
    'apply', 'save', 'edit', 'reject', 'save', 'commit', 'lose', 'accept', 'logout', 'reply', 'login']);
});

it('reaches every editor phase with bounded graph paths', () => {
  const paths = getShortestPaths(editorMachine, {
    input,
    // One representative per phase keeps the graph finite. The property
    // test above varies the unbounded counters and remote snapshots.
    serializeState: state => String(state.value),
    // The graph counts candidate edges, including transitions to visited phases.
    limit: 16 * Object.keys(editorMachine.states).length,
    events: ({ context }): EventFrom<typeof editorMachine>[] => [
      { type: 'SERVER', doc: row(0) }, { type: 'SERVER', doc: draft('2', { status: 'SENT' }) },
      { type: 'EDIT' }, { type: 'SAVE' }, { type: 'VALID', sequence: context.sequence },
      { type: 'INVALID', sequence: context.sequence }, { type: 'CUSTOMER_MISSING', id: 'gone' },
      { type: 'OFFLINE' }, { type: 'CONFLICT' }, { type: 'READ', doc: row(1) },
      { type: 'READ_FAILED' }, { type: 'UNAVAILABLE' }, { type: 'MISSING' },
      { type: 'EXHAUSTED' }, { type: 'RETIRE' },
    ],
  });
  expect(paths.map(path => path.state.value).sort()).toEqual(Object.keys(editorMachine.states).sort());
});
