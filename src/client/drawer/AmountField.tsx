import { CURRENCY_CODES, type CurrencyCode } from "@shared/money";
import { useEffect, useId, useRef } from "react";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";

type AmountFieldProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  /** Shows a currency select next to the amount; omit for a fixed currency (shown as a suffix). */
  currency: CurrencyCode;
  onCurrencyChange?: (currency: CurrencyCode) => void;
  /** Focus on mount: the first thing a partner types is the amount. */
  autoFocus?: boolean;
  hint?: string;
  large?: boolean;
};

/** A decimal amount input (numeric keyboard on phones) with its currency. */
export function AmountField({
  label,
  value,
  onChange,
  error,
  currency,
  onCurrencyChange,
  autoFocus,
  hint,
  large,
}: AmountFieldProps) {
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;

  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  return (
    <Field data-invalid={error ? true : undefined} className="gap-2">
      <FieldLabel htmlFor={id} className={cn(large && "text-muted-foreground")}>
        {label}
      </FieldLabel>
      <div className="flex items-center gap-2">
        <Input
          ref={ref}
          id={id}
          data-autofocus={autoFocus ? "" : undefined}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={cn(error && errorId, hint && hintId) || undefined}
          className={cn(
            "font-numbers",
            large &&
              "h-20 rounded-3xl px-5 text-4xl font-semibold tracking-tight md:h-20 md:text-4xl placeholder:text-muted-foreground/50",
          )}
        />
        {onCurrencyChange ? (
          <NativeSelect
            aria-label={`${label} currency`}
            value={currency}
            onChange={(e) => onCurrencyChange(e.target.value as CurrencyCode)}
            className={cn(
              "w-28 shrink-0 font-numbers",
              large && "[&_select]:h-20 [&_select]:rounded-3xl [&_select]:text-base md:[&_select]:h-20",
            )}
          >
            {CURRENCY_CODES.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </NativeSelect>
        ) : (
          <span className="shrink-0 rounded-4xl bg-muted px-3 py-1.5 font-numbers text-sm text-muted-foreground">
            {currency}
          </span>
        )}
      </div>
      {hint && <FieldDescription id={hintId}>{hint}</FieldDescription>}
      {error && <FieldError id={errorId}>{error}</FieldError>}
    </Field>
  );
}
