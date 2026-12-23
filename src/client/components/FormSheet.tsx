import type { ReactNode } from "react";
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

type FormSheetProps = {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  /** Sticky bottom area, e.g. the Save button. */
  footer?: ReactNode;
  className?: string;
};

/**
 * The app's edit panel: full screen on phones, a max-w-md panel from the right on desktop.
 * Radix handles focus trapping, Escape, overlay clicks and restoring focus to the opener.
 */
export function FormSheet({ open, onClose, title, children, footer, className }: FormSheetProps) {
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent
        side="right"
        aria-describedby={undefined}
        onEscapeKeyDown={(event) => {
          const target = event.target;
          if (
            target instanceof HTMLInputElement &&
            target.matches('[role="combobox"][aria-expanded="true"]')
          ) {
            event.preventDefault();
          }
        }}
        className={cn("w-full gap-0 bg-background data-[side=right]:w-full sm:max-w-md", className)}
      >
        <SheetHeader className="border-b px-4 py-4 pr-14">
          <SheetTitle className="text-lg font-semibold">{title}</SheetTitle>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto px-4 py-4">{children}</div>
        {footer && (
          <SheetFooter className="border-t px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {footer}
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  );
}
