import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { fields, type Delimiter, type Field, type Mapping } from './statement/protocol';

// Undefined selects the standard CSV. Null means the operator is still mapping.
export type Format = Mapping | null | undefined;
interface Props {
  disabled: boolean;
  mapped: boolean;
  onChange: (format: Format) => void;
  onPreview: (delimiter: Delimiter, onHeaders: (headers: string[]) => void) => void;
}

const unassigned: Mapping['columns'] = {
  transaction_id: -1,
  booked_on: -1,
  reference: -1,
  amount: -1,
  currency: -1,
};
function duplicates(columns: Mapping['columns']) {
  const assigned = Object.values(columns).filter((index) => index >= 0);
  return new Set(assigned).size !== assigned.length;
}

export function ColumnMapping({ disabled, mapped, onChange, onPreview }: Props) {
  const { t } = useTranslation();
  const [delimiter, setDelimiter] = useState<Delimiter>(',');
  const [headers, setHeaders] = useState<string[]>([]);
  const [columns, setColumns] = useState(unassigned);

  function reset(enabled = true) {
    setHeaders([]);
    setColumns(unassigned);
    onChange(enabled ? null : undefined);
  }

  function assign(field: Field, index: number) {
    const next = { ...columns, [field]: index };
    setColumns(next);
    const complete = fields.every((key) => next[key] >= 0 && next[key] < headers.length);
    onChange(complete && !duplicates(next) ? { delimiter, columns: next } : null);
  }

  return (
    <>
      <label className="flex min-h-10 items-center gap-2 px-1">
        <input
          type="checkbox"
          checked={mapped}
          disabled={disabled}
          className="accent-primary size-4"
          onChange={(event) => reset(event.currentTarget.checked)}
        />
        {t('statement.mapping.enable')}
      </label>
      {mapped && (
        <fieldset
          disabled={disabled}
          className="bg-muted w-full min-w-0 space-y-3 rounded-lg p-3"
        >
          <legend className="sr-only">{t('statement.mapping.enable')}</legend>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex flex-wrap items-center gap-2">
              {t('statement.mapping.delimiter')}
              <select
                value={delimiter}
                className="bg-background h-10 rounded-md border px-2"
                onChange={(event) => {
                  reset();
                  setDelimiter(event.currentTarget.value === ';' ? ';' : ',');
                }}
              >
                <option value=",">{t('statement.mapping.comma')} (,)</option>
                <option value=";">{t('statement.mapping.semicolon')} (;)</option>
              </select>
            </label>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                reset();
                onPreview(delimiter, setHeaders);
              }}
            >
              {t('statement.mapping.preview')}
            </Button>
          </div>
          <p className="text-muted-foreground text-xs">{t('statement.mapping.hint')}</p>
          {headers.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
              {fields.map((field) => (
                <label key={field} className="grid min-w-0 gap-1 font-medium">
                  {t('statement.mapping.' + field)}
                  <select
                    className="bg-background h-10 w-full min-w-0 rounded-md border px-2 font-normal"
                    value={columns[field]}
                    onChange={(event) => assign(field, Number(event.currentTarget.value))}
                  >
                    <option value="-1">{t('statement.mapping.choose')}</option>
                    {headers.map((header, index) => (
                      <option key={index} value={index}>
                        {index + 1}. {header}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          )}
          {duplicates(columns) && (
            <p role="alert" className="text-rose-800">
              {t('statement.errors.MAPPING')}
            </p>
          )}
        </fieldset>
      )}
    </>
  );
}
