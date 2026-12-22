import { buckets, type ReceivablesFilters } from '@/api/receivables';

export function readFilters(params: URLSearchParams): ReceivablesFilters {
  function read(key: keyof ReceivablesFilters) {
    const values = params.getAll(key);
    return values.length === 1 ? values[0] : '';
  }

  const currency = read('currency');
  const customerId = read('customerId');
  const page = read('page');
  return {
    currency: /^[a-z]{3}$/i.test(currency) ? currency.toUpperCase() : undefined,
    customerId: /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(customerId)
      ? customerId.toLowerCase()
      : undefined,
    bucket: buckets.find((value) => value === read('bucket')) ?? 'ALL',
    sort: read('sort') === 'NEWEST' ? 'NEWEST' : 'OLDEST',
    page: /^\d{1,5}$/.test(page) && Number(page) <= 10000 ? Number(page) : 0,
    size: read('size') === '50' ? 50 : 25,
  };
}

export function writeFilters(filters: ReceivablesFilters) {
  const params = new URLSearchParams();
  if (filters.currency) params.set('currency', filters.currency);
  if (filters.customerId) params.set('customerId', filters.customerId);
  if (filters.bucket !== 'ALL') params.set('bucket', filters.bucket);
  if (filters.sort !== 'OLDEST') params.set('sort', filters.sort);
  if (filters.page > 0) params.set('page', String(filters.page));
  if (filters.size !== 25) params.set('size', String(filters.size));
  return params;
}
