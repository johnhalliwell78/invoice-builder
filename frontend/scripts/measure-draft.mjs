// Run with Node 24 against the loopback invoice-e2e production build.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { chromium, request } from '@playwright/test';
import { api, fixture, login, web } from '../e2e/fixtures.ts';

const db = execFileSync('docker', ['compose', '-p', 'invoice-e2e', '-f', '../docker/compose.e2e.yml',
  'ps', '-q', 'postgres'], { encoding: 'utf8' }).trim();
assert.ok(db, 'Start the isolated invoice-e2e stack');
const mounts = execFileSync('docker', ['inspect', '--format', '{{json .HostConfig.Tmpfs}}', db]);
assert.ok(Object.hasOwn(JSON.parse(mounts), '/var/lib/postgresql/data'));

const http = await request.newContext();
const browser = await chromium.launch();
try {
  const account = await fixture(http);
  const page = await browser.newPage({ baseURL: web });
  await page.goto('/login');
  await login(page, account.email);
  console.log('Chromium', browser.version());
  async function scripts(target, label) {
    const urls = await target.evaluate(() => [...new Set(performance.getEntriesByType('resource')
      .map(entry => entry.name).filter(name => name.endsWith('.js')))]);
    let total = 0;
    for (const url of urls) {
      assert.equal(new URL(url).origin, web);
      const response = await http.get(url);
      assert.ok(response.ok());
      total += gzipSync(await response.body()).length;
    }
    console.log(label, 'gzip bytes', total, 'scripts', urls.map(url => url.split('/').at(-1)).sort().join(' '));
  }
  for (const lines of [1, 100]) {
    const { id } = await account.post('/invoices', {
      customerId: account.customerId, currency: 'EUR', issueDate: '2026-12-18', dueDate: '2030-01-01',
      lineItems: Array.from({ length: lines }, (_, i) =>
        ({ description: 'Sample ' + i, quantity: '2', unitPrice: '50', taxRate: '19' })),
    });
    const path = '/invoices/' + id;
    let writes = 0;
    let previews = 0;
    let detailReads = 0;
    const count = req => {
      if (req.method() === 'GET' && req.url() === api + path) detailReads++;
      if (req.method() === 'POST' && req.url() === api + '/invoices/preview-totals') previews++;
      if (req.method() === 'PUT' && req.url() === api + path) writes++;
    };
    page.on('request', count);
    await page.goto(path + '/edit');
    const input = page.getByLabel('Unit price 1', { exact: true });
    await input.waitFor();
    const totals = page.getByRole('status', { name: 'Total' });
    await totals.getByText(lines === 1 ? '€119.00' : '€11,900.00', { exact: true }).waitFor();
    const initialPreviews = previews;
    await input.focus();
    const times = [];
    for (let i = 0; i < 35; i++) {
      const ms = await input.evaluate(async (el, next) => {
        const start = performance.now();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, next);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return performance.now() - start;
      }, String(50 + i));
      if (i >= 5) times.push(ms);
    }
    assert.equal(await input.inputValue(), '84');
    // Wait for the debounced preview outside the timed samples.
    await totals.getByText(lines === 1 ? '€199.92' : '€11,980.92', { exact: true }).waitFor();
    assert.equal(await input.evaluate(el => document.activeElement === el), true);
    times.sort((a, b) => a - b);
    const percentile = p => times[Math.ceil(p * times.length) - 1].toFixed(1);
    console.log(JSON.stringify({
      lines, samples: times.length, medianMs: percentile(.5), p95Ms: percentile(.95),
      detailReads, initialPreviews, editPreviews: previews - initialPreviews, writes,
    }));
    assert.equal(previews - initialPreviews, 1);
    assert.equal(writes, 0);
    page.off('request', count);
    if (lines === 1) {
      await scripts(page, 'editor');
      const headers = { ...account.headers };
      // Keep this measurement usable on the pre-revision baseline too.
      const data = (await (await http.get(api + path, { headers })).json()).data;
      if (data.draftRevision != null) headers['X-Draft-Revision'] = data.draftRevision;
      const sent = await http.post(api + path + '/send', { headers, data: { skipEmail: true } });
      assert.ok(sent.ok());
      const recipient = await browser.newPage({ baseURL: web });
      await recipient.goto('/i/' + (await sent.json()).data.publicToken);
      await recipient.getByText('Sample 0', { exact: true }).first().waitFor();
      await scripts(recipient, 'recipient');
      await recipient.close();
    }
  }
} finally {
  await browser.close();
  await http.dispose();
}
