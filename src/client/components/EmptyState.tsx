import type { ReactNode } from "react";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { cn } from "@/lib/utils";

type EmptyStateProps = { title: string; children?: ReactNode; action?: ReactNode; className?: string };

/** What a list shows when it has nothing in it: a title, an optional hint and action. */
export function EmptyState({ title, children, action, className }: EmptyStateProps) {
  return (
    <Empty className={cn("border border-dashed bg-muted/30 py-10", className)}>
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        {children && <EmptyDescription>{children}</EmptyDescription>}
      </EmptyHeader>
      {action && <EmptyContent>{action}</EmptyContent>}
    </Empty>
  );
}
