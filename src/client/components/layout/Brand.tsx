import { IconWallet } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";

/** The app's wordmark: a small violet tile and the name. */
export function Brand() {
  return (
    <Link
      to="/"
      activeOptions={{ exact: true }}
      className="flex items-center gap-2 rounded-xl font-heading text-lg font-semibold tracking-tight outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <span className="flex size-8 items-center justify-center rounded-xl bg-primary text-primary-foreground">
        <IconWallet className="size-5" aria-hidden="true" />
      </span>
      Brutal Budget
    </Link>
  );
}
