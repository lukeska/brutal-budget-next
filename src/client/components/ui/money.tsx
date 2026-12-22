import { type CurrencyCode, exponentOf, formatMinor, formatWholeMinor } from "@shared/money";
import { useHeaderCurrency } from "../../features/display-currency";
import { cn } from "../../lib/cn";

type MoneyProps = {
  minor: number;
  currency: CurrencyCode;
  /** Show "+" / "−" and colour the amount green or red. The sign is always there, never colour alone. */
  signed?: boolean;
  whole?: boolean;
  className?: string;
  title?: string;
};

const MINUS = "−";

export function Money({ minor, currency, signed = false, whole = false, className, title }: MoneyProps) {
  const magnitude = (whole ? formatWholeMinor : formatMinor)(Math.abs(minor), currency);
  const roundedToZero = whole && Math.abs(minor) * 2 < 10 ** exponentOf(currency);
  const sign = roundedToZero ? "" : minor < 0 ? MINUS : signed && minor > 0 ? "+" : "";
  return (
    <span
      title={title}
      className={cn(
        "font-numbers whitespace-nowrap",
        signed && minor > 0 && "text-positive",
        signed && minor < 0 && "text-destructive",
        className,
      )}
    >
      {sign}
      {magnitude}
    </span>
  );
}

/** A read-only amount. Keep its recorded currency when secondary display is off or no rate is available. */
export function DisplayMoney({
  minor,
  currency,
  baseMinor,
  ...props
}: MoneyProps & { baseMinor?: number | null }) {
  const display = useHeaderCurrency();
  const converted =
    display?.showingSecondary && baseMinor !== null
      ? baseMinor === undefined || currency === display.currency
        ? display.convertFrom(minor, currency)
        : display.convert(baseMinor)
      : null;
  return display && converted !== null ? (
    <Money
      {...props}
      minor={converted}
      currency={display.currency}
      title={currency === display.currency ? props.title : formatMinor(minor, currency)}
    />
  ) : (
    <Money {...props} minor={minor} currency={currency} />
  );
}
