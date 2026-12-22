import { useId, useState } from 'react';
import type { UseFormRegisterReturn } from 'react-hook-form';
import { useTranslation } from 'react-i18next';

import { useProductSearch } from '@/hooks/useProducts';
import type { Product } from '@/api/products';
import { Input } from '@/components/ui/input';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';

interface Props {
  registration: UseFormRegisterReturn;
  onPick: (product: Product) => void;
  label?: string;
  placeholder?: string;
  invalid?: boolean;
}

/**
 * Description input that suggests catalog products while typing.
 * Picking a suggestion is delegated to the parent so it can fill
 * sibling fields (unit price, tax rate) through the form API.
 */
export function ProductAutocompleteInput({ registration, onPick, label, placeholder, invalid }: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const debounced = useDebouncedValue(query, 300);
  const search = useProductSearch(open ? debounced : '');
  const results = query === debounced && !search.isPlaceholderData ? search.data?.content ?? [] : [];
  const listId = useId();
  const [active, setActive] = useState(-1);
  const expanded = open && results.length > 0;

  function pick(product: Product) {
    onPick(product);
    setOpen(false);
    setQuery('');
    setActive(-1);
  }

  return (
    <div className="relative">
      <Input
        placeholder={placeholder}
        role="combobox"
        aria-label={label ?? placeholder}
        aria-autocomplete="list"
        aria-controls={expanded ? listId : undefined}
        aria-activedescendant={expanded && results[active] ? `${listId}-${active}` : undefined}
        aria-invalid={invalid}
        aria-expanded={expanded}
        autoComplete="off"
        {...registration}
        onChange={(e) => {
          setActive(-1);
          setQuery(e.target.value);
          setOpen(true);
          void registration.onChange(e);
        }}
        onBlur={(e) => {
          setOpen(false);
          void registration.onBlur(e);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
          if (!expanded) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const next = e.key === 'ArrowDown'
              ? Math.min(active + 1, results.length - 1)
              : Math.max(active - 1, 0);
            setActive(next);
            document.getElementById(`${listId}-${next}`)?.scrollIntoView?.({ block: 'nearest' });
          } else if (e.key === 'Enter' && results[active]) {
            e.preventDefault();
            pick(results[active]);
          }
        }}
      />
      {expanded && (
        <ul id={listId}
          role="listbox"
          aria-label={t('products.title')}
          className="absolute z-10 mt-1 max-h-64 w-full overflow-auto rounded-md border bg-background shadow-md"
        >
          {results.map((p, index) => (
            <li key={p.id} role="presentation">
              <button
                type="button"
                role="option"
                id={`${listId}-${index}`}
                tabIndex={-1}
                aria-selected={index === active}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-accent aria-selected:bg-accent"
                // preventDefault keeps the input focused so blur doesn't kill the click
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(p)}
              >
                <span className="truncate">
                  {p.name}
                  {p.category && (
                    <span className="ml-2 text-xs text-muted-foreground">{p.category}</span>
                  )}
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {Number(p.unitPrice).toFixed(2)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
