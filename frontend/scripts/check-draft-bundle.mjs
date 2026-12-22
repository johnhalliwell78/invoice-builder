// Run in frontend with the same Vite config as the production build.
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';

const result = await build({ logLevel: 'error', build: { write: false } });
const chunks = result.output.filter(chunk => chunk.type === 'chunk');
const entry = chunks.filter(chunk => chunk.isEntry);
function imports(route) {
  const root = chunks.find(chunk => chunk.name === route);
  assert.ok(root, 'Missing route ' + route);
  const active = new Set([...entry, root]);
  for (const chunk of active) {
    for (const dependency of chunks) {
      if (chunk.imports.includes(dependency.fileName)) active.add(dependency);
    }
  }
  const modules = new Set([...active].flatMap(chunk => Object.keys(chunk.modules)));
  const count = re => [...modules].filter(name => re.test(name)).length;
  const sizes = {
    gzip: [...active].reduce((sum, chunk) => sum + gzipSync(chunk.code).byteLength, 0),
    actors: count(/node_modules\/(?:@xstate\/react|xstate)\//),
    editor: count(/\/draft\/(?:editorMachine|useDraftEditor)\.ts$/),
    copy: count(/\/locales\/draftEditor\.(?:en|de|fr)\.json$/),
    actionCopy: count(/\/locales\/draftAction\.(?:en|de|fr)\.json$/),
    reviewCopy: count(/\/locales\/draftReview\.(?:en|de|fr)\.json$/),
    review: count(/\/draft\/DraftConflictReview\.tsx$/),
  };
  console.log(route, sizes);
  return sizes;
}

const editor = imports('InvoiceFormPage');
const detail = imports('InvoiceDetailPage');
const review = imports('DraftConflictReview');
const publicView = imports('PublicInvoicePage');
assert.ok(editor.actors > 0 && editor.editor > 0);
assert.equal(editor.review + editor.actionCopy + editor.reviewCopy, 0);
assert.equal(review.review, 1);
assert.equal(review.reviewCopy, 3);
assert.equal(detail.actors + detail.editor + detail.copy + detail.review + detail.reviewCopy, 0);
assert.equal(detail.actionCopy, 3);
assert.equal(publicView.actors + publicView.editor + publicView.copy + publicView.actionCopy + publicView.review + publicView.reviewCopy, 0);
assert.equal(editor.copy, 3);
