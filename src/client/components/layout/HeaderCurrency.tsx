import type { LatestRates } from "@shared/schemas/stats";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useMe } from "../../features/auth/use-me";
import {
  HeaderCurrencyContext,
  useDisplayCurrency,
  useHeaderCurrency,
} from "../../features/display-currency";
import { useSettings } from "../../features/settings/api";
import { api } from "../../lib/api";
import { Button } from "../ui/button";

const NO_RATES: LatestRates = { date: null, rates: {} };

export function HeaderCurrencyProvider({ children }: { children: ReactNode }) {
  const { data: me } = useMe();
  const { data: settings } = useSettings(Boolean(me?.secondaryCurrency && !me.mustChangePassword));
  const baseCurrency = settings?.household.baseCurrency;
  const { data: rates } = useQuery({
    queryKey: ["rates", "latest"],
    queryFn: () => api.get<LatestRates>("/api/rates/latest"),
    enabled: Boolean(baseCurrency && me?.secondaryCurrency && me.secondaryCurrency !== baseCurrency),
    staleTime: 5 * 60_000,
  });
  const display = useDisplayCurrency(
    baseCurrency ? { baseCurrency, latestRates: rates ?? NO_RATES } : undefined,
  );
  return <HeaderCurrencyContext value={baseCurrency ? display : null}>{children}</HeaderCurrencyContext>;
}

export function CurrencyToggle() {
  const display = useHeaderCurrency();
  if (!display?.nextCurrency) return null;
  return (
    <Button
      variant="outline"
      size="sm"
      className="min-h-11 shrink-0 whitespace-nowrap md:min-h-8"
      onClick={display.toggle}
      disabled={!display.canToggle}
      title={display.canToggle ? undefined : "Exchange rate unavailable"}
    >
      Show in {display.nextCurrency}
    </Button>
  );
}
