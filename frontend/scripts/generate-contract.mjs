import { readFile, writeFile } from 'node:fs/promises';
import openapiTS, { astToString } from 'openapi-typescript';

const url = new URL('../src/types/invoices.generated.ts', import.meta.url);
const api = process.env.API_URL ?? 'http://127.0.0.1:18080';
const response = await fetch(api + '/v3/api-docs', { signal: AbortSignal.timeout(15000) });
if (!response.ok) throw new Error(`OpenAPI fetch failed with HTTP ${response.status}`);
const spec = await response.json();
const schemas = {};
const paths = {};
// Keep only the invoice and report operations and their transitive component references.
function collect(value) {
  if (!value || typeof value !== 'object') return;
  if (value.$ref) {
    const name = value.$ref.split('/').at(-1);
    if (Object.hasOwn(schemas, name)) return;
    const schema = spec.components.schemas[name];
    if (!schema) throw new Error(`Unresolved schema ${name}`);
    schemas[name] = schema;
    collect(schema);
  } else {
    Object.values(value).forEach(collect);
  }
}
for (const [path, method] of [
  ['/api/v1/reports/cash-activity', 'get'],
  ['/api/v1/receivables', 'get'],
  ['/api/v1/invoices', 'get'],
  ['/api/v1/invoices/{id}', 'get'],
  ['/api/v1/invoices/{id}', 'put'],
  ['/api/v1/invoices/{id}', 'delete'],
  ['/api/v1/invoices/{id}/send', 'post'],
  ['/api/v1/invoices/{id}/issue-credit-note', 'post'],
  ['/api/v1/invoices/{id}/email-preview', 'get'],
  ['/api/v1/public/invoices/{token}', 'get'],
  ['/api/v1/invoices/preview-totals', 'post'],
]) {
  const operation = spec.paths[path]?.[method];
  if (!operation) throw new Error(`Missing ${method} ${path}`);
  if (method === 'put' || method === 'delete' || path.endsWith('/send') || path.endsWith('/issue-credit-note')) {
    const header = operation.parameters?.find(p => p.in === 'header' && p.name === 'X-Draft-Revision');
    if (!header?.required || header.schema?.type !== 'string') {
      throw new Error(`Expected required draft revision for ${method} ${path}`);
    }
  }
  paths[path] = { ...paths[path], [method]: operation };
  collect(operation);
}
const balance = ['amountDue', 'overpayment', 'creditedAmount'];
const requiredDecimals = {
  CashEvent: ['amount'],
  CashTotals: ['received', 'reversed', 'net'],
  InvoiceResponse: [...balance, 'draftRevision'],
  EmailPreviewResponse: ['draftRevision'],
  PublicInvoiceResponse: balance,
  InvoiceListItem: balance,
  PreviewTotals: ['subtotal', 'taxTotal', 'discountAmount', 'total'],
  ReceivableRow: ['total', 'amountPaid', 'creditedAmount', 'amountDue'],
  ReceivableSummary: ['open', 'pastDue'],
  AgeBucket: ['amount'],
};
for (const [name, fields] of Object.entries(requiredDecimals)) {
  for (const field of fields) {
    if (
      schemas[name]?.properties[field]?.type !== 'string' ||
      !schemas[name].required?.includes(field)
    ) {
      throw new Error(`Expected required decimal string for ${name}.${field}`);
    }
  }
}

const ast = await openapiTS(
  { openapi: spec.openapi, info: spec.info, paths, components: { schemas } },
  { alphabetize: true },
);
const output =
  '// Generated from springdoc by pnpm contract:generate. Do not edit.\n' + astToString(ast);
if (process.argv.includes('--check')) {
  if (output !== (await readFile(url, 'utf8'))) {
    throw new Error('Invoice contract changed. Inspect the API and run pnpm contract:generate.');
  }
} else {
  await writeFile(url, output);
}
