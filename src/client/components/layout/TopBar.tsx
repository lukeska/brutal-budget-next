import { IconLogout } from "@tabler/icons-react";
import { AddButton } from "../AddButton";
import { Button } from "../ui/button";
import { Brand } from "./Brand";
import { CurrencyToggle } from "./HeaderCurrency";
import { NavLinks, useLogout } from "./nav";

/** Desktop navigation (md and wider): brand, sections, "Add", log out. */
export function TopBar() {
  const logout = useLogout();
  return (
    <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-5xl items-center gap-2 px-4 lg:gap-8 lg:px-8">
        <Brand />
        <nav aria-label="Main" className="flex-1">
          <NavLinks className="flex items-center text-sm lg:gap-1" linkClassName="px-1.5 lg:px-3" />
        </nav>
        <div className="flex items-center gap-2">
          <CurrencyToggle />
          <AddButton variant="bar" />
          <Button variant="ghost" size="sm" title="Log out" onClick={logout}>
            <IconLogout />
            <span className="max-lg:sr-only">Log out</span>
          </Button>
        </div>
      </div>
    </header>
  );
}
