import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSessionMutation } from '@/hooks/useSessionMutation';
import {
  createProduct,
  deleteProduct,
  getProduct,
  listProducts,
  suggestProducts,
  updateProduct,
  type ProductListParams,
  type ProductPayload,
} from '@/api/products';

const KEY = ['products'] as const;

export function useProductList(params: ProductListParams) {
  return useQuery({
    queryKey: [...KEY, 'list', params],
    queryFn: () => listProducts(params),
    placeholderData: keepPreviousData,
  });
}

/** Active-only lookup for the invoice line-item autocomplete. */
export function useProductSearch(query: string) {
  return useQuery({
    queryKey: [...KEY, 'search', query],
    queryFn: ({ signal }) => suggestProducts(query, signal),
    enabled: query.trim().length > 0 && query.length <= 500,
    gcTime: 0,
    retry: false,
  });
}

export function useProduct(id: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'detail', id],
    queryFn: () => getProduct(id as string),
    enabled: !!id,
  });
}

export function useCreateProduct() {
  const qc = useQueryClient();
  return useSessionMutation({
    mutationFn: (payload: ProductPayload) => createProduct(payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useUpdateProduct(id: string) {
  const qc = useQueryClient();
  return useSessionMutation({
    mutationFn: (payload: ProductPayload) => updateProduct(id, payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useDeleteProduct() {
  const qc = useQueryClient();
  return useSessionMutation({
    mutationFn: (id: string) => deleteProduct(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}
