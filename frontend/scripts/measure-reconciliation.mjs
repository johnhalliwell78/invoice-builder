// Opt-in only. Run in frontend/ with Node 24 and the invoice-e2e production build.
// Uses only the disposable app, synthetic rows and a temporary loopback harness.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { arch, cpus, platform, release, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { chromium, request } from '@playwright/test';
import { build, preview } from 'vite';
import { api as apiBase, fixture, web } from '../e2e/fixtures.ts';
import { cashFixture, header, openCash } from '../e2e/cashFixture.ts';

const today = new Date().toISOString().slice(0, 10);
const count = 10000;
const csv = [
  header,
  ...Array.from({ length: count }, (_, i) => `T${i + 1},${today},SCALE-${i + 1},1.00,EUR`),
].join('\n');
const compose = ['compose', '-p', 'invoice-e2e', '-f', '../docker/compose.e2e.yml'];
function checkDisposableDatabase() {
  const db = execFileSync('docker', [...compose, 'ps', '-q', 'postgres'], {
    encoding: 'utf8',
  }).trim();
  assert.ok(db, 'Start the disposable invoice-e2e project first');
  const mounts = JSON.parse(
    execFileSync('docker', ['inspect', '--format', '{{json .HostConfig.Tmpfs}}', db], {
      encoding: 'utf8',
    }),
  );
  assert.ok(
    mounts && Object.hasOwn(mounts, '/var/lib/postgresql/data'),
    'Expected a disposable database',
  );
}

function seed(customer) {
  assert.match(customer, /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i);
  // Only the customer just created by fixture() can contribute rows.
  const result = execFileSync(
    'docker',
    [
      ...compose,
      'exec',
      '-T',
      'postgres',
      'psql',
      '-X',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'e2e',
      '-d',
      'invoice_e2e',
    ],
    {
      encoding: 'utf8',
      input: `with docs as (
      insert into invoice(tenant_id,customer_id,invoice_number,status,doc_type,currency,issue_date,due_date,subtotal,total,amount_paid)
      select c.tenant_id,c.id,'SCALE-'||n,'PAID','INVOICE','EUR','${today}','${today}',1,1,1
      from customer c cross join generate_series(1,${count}) n where c.id='${customer}'
      returning id, tenant_id
    ) insert into payment(tenant_id,invoice_id,amount,method,paid_on)
      select tenant_id,id,1,'BANK_TRANSFER','${today}' from docs;`,
    },
  );
  assert.equal(result.trim(), 'INSERT 0 ' + count);
}

// Install instrumentation in this Chromium context only. No testing hooks in the app.
function observe() {
  const now = () => performance.now();
  const paint = () =>
    new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(now()))),
    );
  const button = (name) =>
    [...document.querySelectorAll('button')].find((b) => b.textContent === name);
  const results = () => document.querySelector('table[aria-label="Statement rows"] tbody tr');
  const tasks = [];
  const supported = PerformanceObserver.supportedEntryTypes.includes('longtask');
  if (supported)
    new PerformanceObserver((list) => tasks.push(...list.getEntries())).observe({
      type: 'longtask',
    });
  const live = new Set();
  window.cleanup = { compared: 0, cancelled: 0, peakLive: 0, live: 0 };
  let run;
  const send = XMLHttpRequest.prototype.send;
  const open = XMLHttpRequest.prototype.open;
  const reads = new WeakSet();
  XMLHttpRequest.prototype.open = function (method, url, ...args) {
    if (
      method.toUpperCase() === 'GET' &&
      new URL(url, location.href).pathname === '/api/v1/reports/cash-activity'
    )
      reads.add(this);
    return open.call(this, method, url, ...args);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    if (reads.has(this)) {
      if (run) {
        run.http = now();
        run.reads++;
      } else {
        // Include the first report load, before the first Compare refetch.
        const start = now();
        this.addEventListener('loadend', () => {
          window.initialReadMs ??= now() - start;
        });
      }
    }
    return send.apply(this, args);
  };
  window.Worker = class extends Worker {
    constructor(url, opts) {
      if (run) run.validated = now();
      super(url, opts);
      live.add(this);
      window.cleanup.peakLive = Math.max(window.cleanup.peakLive, live.size);
      window.asset = String(url);
      const sample = run;
      this.addEventListener('message', ({ data }) => {
        if (data.type !== 'ready') return;
        sample.ready = now();
        sample.output = data;
        if (sample.cancel) window.late++;
      });
    }
    postMessage(message, ...args) {
      if (message.type !== 'start') return super.postMessage(message, ...args);
      const sample = run;
      window.inputs ??= { receipts: message.receipts, range: message.range };
      sample.sent = now();
      if (!sample.cancel) sample.finishProbe = window.measureInputDelay();
      super.postMessage(message, ...args);
      sample.post = now() - sample.sent;
      if (sample.cancel) {
        sample.due = now() + 1;
        setTimeout(() => {
          sample.input = now();
          button('Cancel')?.click();
        }, 1);
      }
    }
    terminate() {
      live.delete(this);
      super.terminate();
    }
  };
  window.late = 0;
  window.trial = async (cancel) => {
    const input = document.querySelector('input[type=file]');
    const transfer = new DataTransfer();
    transfer.items.add(window.file);
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await paint();
    if (button('Compare').disabled || live.size || results()) throw Error('Dirty run');
    const s = (run = { cancel, reads: 0, started: now() });
    button('Compare').click();
    while (cancel ? !s.input || input.files.length : !results()) {
      const alert = document.querySelector('main [role=alert]');
      if (alert || now() - s.started > 15000)
        throw Error(
          JSON.stringify({
            cancel,
            reads: s.reads,
            validated: !!s.validated,
            sent: !!s.sent,
            ready: !!s.ready,
            selected: input.files.length,
            live: live.size,
            alert: !!alert,
          }),
        );
      await new Promise((r) => requestAnimationFrame(r));
    }
    const painted = await paint();
    if (s.reads !== 1 || !s.validated || !s.sent)
      throw Error('Expected exactly one validated read');
    let metrics;
    if (cancel) {
      metrics = { inputDelay: s.input - s.due, cancelPaint: painted - s.due };
    } else {
      const { parseMs, matchMs, counts, slice } = s.output;
      window.expected ??= { counts, slice };
      if (JSON.stringify(window.expected) !== JSON.stringify({ counts, slice }))
        throw Error('Changed classifications');
      const long = tasks.filter((t) => t.startTime >= s.started - 1 && t.startTime < painted);
      metrics = {
        report: s.validated - s.http,
        compare: painted - s.started,
        parse: parseMs,
        match: matchMs,
        send: s.post,
        inputDelay: s.finishProbe(),
        transfer: s.ready - s.validated - parseMs - matchMs,
        render: painted - s.ready,
        longTasks: supported ? long.length : null,
        maxLong: supported ? Math.max(0, ...long.map((t) => t.duration)) : null,
      };
      button('Clear').click();
      await paint();
    }
    run = undefined;
    if (live.size || results() || input.files.length || window.late)
      throw Error('Worker cleanup failed');
    window.cleanup.live = live.size;
    window.cleanup[cancel ? 'cancelled' : 'compared']++;
    return metrics;
  };
}

// Use the same four-millisecond task probe during worker and inline computation.
function installProbe() {
  window.measureInputDelay = () => {
    let last = performance.now();
    let max = 0;
    const timer = setInterval(() => {
      const time = performance.now();
      max = Math.max(max, time - last - 4);
      last = time;
    }, 4);
    return () => {
      clearInterval(timer);
      return max;
    };
  };
}

async function series(sample) {
  const cold = await sample();
  for (let n = 0; n < 5; n++) await sample();
  const raw = [];
  for (let n = 0; n < 30; n++) raw.push(await sample());
  const p95 = {};
  for (const key of Object.keys(cold))
    p95[key] = cold[key] === null ? null : raw.map((row) => row[key]).sort((a, b) => a - b)[28];
  return { cold, p95, raw };
}

async function inline(browser, inputs, expected) {
  const outDir = await mkdtemp(join(tmpdir(), 'cash-inline-'));
  const config = {
    configFile: false,
    logLevel: 'error',
    build: { outDir, emptyOutDir: true, rollupOptions: { input: 'e2e/worker-harness.html' } },
  };
  let server;
  try {
    await build(config);
    server = await preview({ ...config, preview: { host: '127.0.0.1', port: 4196 } });
    const page = await browser.newPage();
    await page.addInitScript(installProbe);
    await page.goto(server.resolvedUrls.local[0] + 'e2e/worker-harness.html');
    await page.evaluate(
      ({ csv, inputs, expected }) => {
        window.file = new File([csv], 'transfers.csv');
        window.inputs = inputs;
        window.expected = JSON.stringify(expected);
      },
      { csv, inputs, expected },
    );
    const comparison = await series(() =>
      page.evaluate(async () => {
        const { receipts, range } = window.inputs;
        const start = performance.now();
        const finishProbe = window.measureInputDelay();
        const { counts, slice, parseMs, matchMs } = await window.runInline(
          window.file,
          receipts,
          range,
        );
        const elapsed = performance.now() - start;
        await new Promise((resolve) => setTimeout(resolve, 8));
        const inputDelay = finishProbe();
        if (JSON.stringify({ counts, slice }) !== window.expected)
          throw Error('Inline classifications differ');
        return { inline: elapsed, parse: parseMs, match: matchMs, inputDelay };
      }),
    );
    const verified = await page.evaluate(verifyPages);
    assert.deepEqual(verified, { statement: count, receipts: count });
    return { comparison, verified };
  } finally {
    await server?.close();
    await rm(outDir, { recursive: true, force: true });
  }
}

async function verifyPages() {
  const { file, inputs } = window;
  const { index } = await window.review(file, inputs.receipts, inputs.range);
  const worker = window.createWorker();
  const ask = (message) =>
    new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('Missing worker reply')), 10000);
      worker.onmessage = ({ data }) => {
        clearTimeout(timeout);
        if (data.type === 'error') reject(Error(data.code));
        else resolve(data);
      };
      worker.postMessage({ ...message, runId: 1 });
    });
  try {
    const { counts } = await ask({ type: 'start', file, ...inputs });
    const verified = { statement: 0, receipts: 0 };
    let requestId = 0;
    for (const view of Object.keys(verified)) {
      const total = Object.values(counts[view]).reduce((a, b) => a + b, 0);
      for (let page = 0; verified[view] < total; page++) {
        const key = { view, filter: 'ALL', page };
        const reply = await ask({ type: 'page', requestId: ++requestId, ...key });
        const expected = index.slice(key);
        if (
          !expected.rows.length ||
          reply.requestId !== requestId ||
          JSON.stringify(reply.slice.rows) !== JSON.stringify(expected.rows)
        ) {
          throw Error('Mismatched worker page ' + view + ' ' + page);
        }
        verified[view] += expected.rows.length;
      }
    }
    return verified;
  } finally {
    worker.terminate();
  }
}

checkDisposableDatabase();
const api = await request.newContext();
const browser = await chromium.launch();
try {
  // Exercise a sudden import on a service that has only seen tiny reports.
  const smallReads = process.argv.includes('--warm-small') ? 24 : 0;
  if (smallReads) {
    const { headers, today: day } = await cashFixture(api, false);
    for (let n = 0; n < smallReads; n++) {
      const report = await api.get(apiBase + '/reports/cash-activity', {
        headers,
        params: { from: day, to: day },
      });
      assert.equal(report.status(), 200);
      assert.equal((await report.json()).data.events.length, 1);
    }
  }
  const { email, customerId } = await fixture(api, { issueDate: today, dueDate: today });
  seed(customerId);
  const page = await browser.newPage({ baseURL: web, viewport: { width: 1360, height: 960 } });
  await page.addInitScript(installProbe);
  await page.addInitScript(observe);
  await openCash(page, email);
  const initialReadMs = await page.evaluate(() => window.initialReadMs);
  assert.ok(Number.isFinite(initialReadMs));
  await page.evaluate((csv) => {
    window.file = new File([csv], 'transfers.csv');
  }, csv);
  const worker = await series(() => page.evaluate(() => window.trial(false)));
  const cancel = await series(() => page.evaluate(() => window.trial(true)));
  await page.waitForTimeout(500);
  const { expected, inputs, asset, late } = await page.evaluate(() => ({
    expected: window.expected,
    inputs: window.inputs,
    asset: window.asset,
    late: window.late,
  }));
  assert.equal(late, 0);
  assert.equal(inputs.receipts.length, count);
  assert.equal(expected.counts.statement.CANDIDATE, count);
  assert.equal(expected.counts.receipts.PAIRED, count);
  assert.equal(expected.slice.rows.length, 25);
  assert.equal(new URL(asset).origin, web);
  const workerBytes = (await (await api.get(asset)).body()).length;
  const cleanup = await page.evaluate(() => window.cleanup);
  assert.deepEqual(cleanup, { compared: 36, cancelled: 36, peakLive: 1, live: 0 });
  await page.close();
  const { comparison, verified } = await inline(browser, inputs, expected);
  const result = {
    host: [platform(), release(), arch(), cpus()[0].model, cpus().length, totalmem()],
    build: 'Vite production',
    chromium: browser.version(),
    today,
    count,
    smallReads,
    initialReadMs,
    csvBytes: Buffer.byteLength(csv),
    workerBytes,
    asset: new URL(asset).pathname,
    late,
    cleanup,
    verified,
    worker,
    cancel,
    comparison,
  };
  console.log(
    JSON.stringify(result, (_k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v), 2),
  );
} finally {
  await browser.close();
  await api.dispose();
}
