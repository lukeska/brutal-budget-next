import { useQueryClient } from "@tanstack/react-query";
import { Link, useRouter } from "@tanstack/react-router";
import { meQueryKey } from "../../features/auth/use-me";
import { api } from "../../lib/api";
import { cn } from "../../lib/cn";

export const NAV_ITEMS = [
  { to: "/", label: "Month" },
  { to: "/accounts", label: "Accounts" },
  { to: "/statistics", label: "Statistics" },
  { to: "/categories", label: "Categories" },
  { to: "/projects", label: "Projects" },
  { to: "/settings", label: "Settings" },
] as const;

type NavLinksProps = { className?: string; linkClassName?: string; onNavigate?: () => void };

/** The six sections. The current one gets aria-current="page" and an underline. */
export function NavLinks({ className, linkClassName, onNavigate }: NavLinksProps) {
  return (
    <ul className={className}>
      {NAV_ITEMS.map((item) => (
        <li key={item.to}>
          <Link
            to={item.to}
            activeOptions={{ exact: item.to === "/" }}
            onClick={onNavigate}
            className={cn(
              "flex min-h-11 items-center rounded-4xl font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground md:min-h-9",
              "outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
              "aria-[current=page]:bg-secondary aria-[current=page]:text-secondary-foreground",
              linkClassName,
            )}
          >
            {item.label}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Ends the session, drops every cached household number, and goes to the login screen. */
export function useLogout() {
  const queryClient = useQueryClient();
  const router = useRouter();
  return async () => {
    try {
      await api.post("/api/auth/logout");
    } finally {
      queryClient.clear();
      queryClient.setQueryData(meQueryKey, null);
      await router.navigate({ href: "/login" });
    }
  };
}
