import type { ReviewIndex } from './match';
import { readHeaders, StatementError } from './parse';
import type { WorkerReply, WorkerRequest } from './protocol';
import { review } from './review';

let activeRun: number | undefined;
let index: ReviewIndex | undefined;

function reply(message: WorkerReply) {
  self.postMessage(message);
}

async function handle(request: WorkerRequest) {
  const { runId } = request;
  if (request.type === 'page') {
    if (activeRun !== runId || !index) return;
    const { requestId, type, runId: id, ...page } = request;
    reply({ type, runId: id, requestId, slice: index.slice(page) });
    return;
  }

  activeRun = runId;
  index = undefined;
  if (request.type === 'preview') {
    const headers = await readHeaders(request.file, request.delimiter);
    if (activeRun === runId) reply({ type: 'preview', runId, headers });
  } else {
    const { file, receipts, range } = request;
    const completed = await review(file, receipts, range, request.mapping);
    if (activeRun !== runId) return;
    index = completed.index;
    reply({ type: 'ready', runId, ...completed.result });
  }
}

// Cancellation terminates the worker, including a synchronous parse in progress.
self.onmessage = ({ data }: MessageEvent<WorkerRequest>) => {
  void handle(data).catch((error: unknown) => {
    if (activeRun !== data.runId) return;
    index = undefined;
    const { code, record } = error instanceof StatementError ? error : new StatementError('WORKER');
    reply({ type: 'error', runId: data.runId, code, record });
  });
};
