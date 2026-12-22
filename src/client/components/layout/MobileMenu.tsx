import { IconLogout, IconMenu2 } from "@tabler/icons-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Brand } from "./Brand";
import { CurrencyToggle } from "./HeaderCurrency";
import { NavLinks, useLogout } from "./nav";

/** Phone navigation (below md): a hamburger that opens a side sheet with the same sections. */
export function MobileMenu() {
  const [open, setOpen] = useState(false);
  const logout = useLogout();
  const close = () => setOpen(false);

  return (
    <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur-md">
      <div className="flex h-14 items-center gap-2 px-4">
        <Brand />
        <div className="ml-auto">
          <CurrencyToggle />
        </div>
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Open menu">
              <IconMenu2 className="size-6" />
            </Button>
          </SheetTrigger>
          <SheetContent side="right" aria-describedby={undefined} className="w-full gap-0 sm:max-w-sm">
            <SheetHeader className="border-b px-4 py-4">
              <SheetTitle className="text-left">Menu</SheetTitle>
            </SheetHeader>
            <nav aria-label="Sections" className="flex-1 overflow-y-auto p-3">
              <NavLinks className="flex flex-col gap-1" linkClassName="px-4 text-lg" onNavigate={close} />
            </nav>
            <SheetFooter className="border-t px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <Button variant="ghost" className="w-full justify-start" onClick={logout}>
                <IconLogout />
                Log out
              </Button>
            </SheetFooter>
          </SheetContent>
        </Sheet>
      </div>
    </header>
  );
}
