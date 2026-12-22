import type {
  Mapping,
  Range,
  Receipt,
} from '../src/features/reports/cashActivity/statement/protocol';
import { review } from '../src/features/reports/cashActivity/statement/review';

function createWorker() {
  return new Worker(
    new URL('../src/features/reports/cashActivity/statement/statement.worker.ts', import.meta.url),
    { type: 'module' },
  );
}

async function runInline(file: File, receipts: Receipt[], range: Range, mapping?: Mapping) {
  return (await review(file, receipts, range, mapping)).result;
}

// The opt-in measurement compares all result pages outside the timed trials.
Object.assign(window, { createWorker, runInline, review });
