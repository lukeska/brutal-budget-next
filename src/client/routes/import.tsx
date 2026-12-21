import { receiptIdSchema } from "@shared/schemas/receipt";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { buttonVariants } from "../components/ui/button";
import { Page } from "../components/ui/page";
import { ImportWizard } from "../features/import/ImportWizard";
import { ReceiptImport, SavedReceipt } from "../features/import/ReceiptImport";
import { api } from "../lib/api";

export const Route = createFileRoute("/import")({
  validateSearch: (search: Record<string, unknown>): { receipt?: string; mode?: "receipt" } => ({
    receipt: receiptIdSchema.safeParse(search.receipt).data,
    mode: search.mode === "receipt" ? "receipt" : undefined,
  }),
  component: ImportPage,
});

function ImportPage() {
  const { receipt, mode } = Route.useSearch();
  const navigate = Route.useNavigate();
  const status = useQuery({
    queryKey: ["import", "receipt-status"],
    queryFn: () => api.get<{ enabled: boolean }>("/api/receipts/status"),
  });
  const enabled = status.data?.enabled === true;
  const reviewing = enabled && mode === "receipt";
  return (
    <Page title="Import">
      {(enabled || receipt) && (
        <nav aria-label="Import format" className="mb-4 flex gap-2">
          <Link
            to="/import"
            search={{}}
            className={buttonVariants({ variant: !reviewing && !receipt ? "secondary" : "outline" })}
          >
            CSV
          </Link>
          {enabled && (
            <Link
              to="/import"
              search={{ mode: "receipt" }}
              className={buttonVariants({ variant: reviewing || receipt ? "secondary" : "outline" })}
            >
              Receipt
            </Link>
          )}
        </nav>
      )}
      {receipt ? (
        <SavedReceipt key={receipt} id={receipt} />
      ) : reviewing ? (
        <ReceiptImport showReceipt={(id) => void navigate({ search: { mode: "receipt", receipt: id } })} />
      ) : (
        <ImportWizard />
      )}
    </Page>
  );
}
