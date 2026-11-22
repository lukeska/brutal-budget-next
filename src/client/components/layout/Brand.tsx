import { IconWallet } from "@tabler/icons-react";

/** The app's wordmark: a small violet tile and the name. */
export function Brand() {
  return (
    <span className="flex items-center gap-2 font-heading text-lg font-semibold tracking-tight">
      <span className="flex size-8 items-center justify-center rounded-xl bg-primary text-primary-foreground">
        <IconWallet className="size-5" aria-hidden="true" />
      </span>
      Brutal Budget
    </span>
  );
}
