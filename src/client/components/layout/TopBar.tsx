import { IconLogout } from "@tabler/icons-react";
import { AddButton } from "../AddButton";
import { Button } from "../ui/button";
import { Brand } from "./Brand";
import { NavLinks, useLogout } from "./nav";

/** Desktop navigation (md and wider): brand, sections, "Add", log out. */
export function TopBar() {
  const logout = useLogout();
  return (
    <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-5xl items-center gap-8 px-8">
        <Brand />
        <nav aria-label="Main" className="flex-1">
          <NavLinks className="flex items-center gap-1 text-sm" linkClassName="px-3" />
        </nav>
        <div className="flex items-center gap-2">
          <AddButton variant="bar" />
          <Button variant="ghost" size="sm" onClick={logout}>
            <IconLogout />
            Log out
          </Button>
        </div>
      </div>
    </header>
  );
}
