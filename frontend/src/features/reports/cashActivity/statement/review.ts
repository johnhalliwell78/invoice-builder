import { classify } from './match';
import { readStatement } from './parse';
import type { Mapping, Range, Receipt } from './protocol';

export async function review(file: File, receipts: Receipt[], range: Range, mapping?: Mapping) {
  const started = performance.now();
  const rows = await readStatement(file, mapping);
  const parsed = performance.now();
  const index = classify(rows, receipts, range);
  const result = {
    counts: index.counts,
    slice: index.slice({ view: 'statement', filter: 'ALL', page: 0 }),
    parseMs: parsed - started,
    matchMs: performance.now() - parsed,
  };
  return { index, result };
}
