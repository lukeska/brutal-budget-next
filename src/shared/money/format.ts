import { minorToDecimalString } from "./amount";
import { type CurrencyCode, exponentOf } from "./currencies";

const formatters = new Map<string, Intl.NumberFormat>();

/** Formats minor units for display in the given locale (the runtime default when omitted). */
export function formatMinor(minor: number, currency: CurrencyCode, locale?: string): string {
  return format(minor, currency, exponentOf(currency), locale);
}

/** Formats a summary amount rounded to the nearest whole currency unit. */
export function formatWholeMinor(minor: number, currency: CurrencyCode, locale?: string): string {
  return format(minor, currency, 0, locale);
}

function format(minor: number, currency: CurrencyCode, fractionDigits: number, locale?: string): string {
  const key = `${locale ?? ""}|${currency}|${fractionDigits}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    });
    formatters.set(key, formatter);
  }
  // A decimal string keeps the value exact; no float division on amounts.
  return formatter.format(minorToDecimalString(minor, currency) as Intl.StringNumericLiteral);
}
