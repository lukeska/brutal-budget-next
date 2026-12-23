import { receiptIdSchema } from "@shared/schemas/receipt";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";
import { buttonVariants } from "../components/ui/button";
import { Page } from "../components/ui/page";
import { useMe } from "../features/auth/use-me";
import { ImportWizard } from "../features/import/ImportWizard";
import { PayslipImport } from "../features/import/PayslipImport";
import { ReceiptImport, SavedReceipt } from "../features/import/ReceiptImport";
import { PayslipDetail } from "../features/payslips/PayslipDetail";
import { api } from "../lib/api";

export const Route = createFileRoute("/import")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { receipt?: string; payslip?: string; mode?: "receipt" | "payslip" } => ({
    receipt: receiptIdSchema.safeParse(search.receipt).data,
    payslip: z.uuid().safeParse(search.payslip).data,
    mode: search.mode === "receipt" || search.mode === "payslip" ? search.mode : undefined,
  }),
  component: ImportPage,
});

function ImportPage() {
  const { receipt, payslip, mode } = Route.useSearch();
  const ownerId = useMe().data?.id;
  const navigate = Route.useNavigate();
  const status = useQuery({
    queryKey: ["import", "receipt-status"],
    queryFn: () => api.get<{ enabled: boolean }>("/api/receipts/status"),
  });
  const enabled = status.data?.enabled === true;
  const reviewing = enabled && mode === "receipt";
  const payroll = mode === "payslip";
  const showPayslip = (id?: string) => void navigate({ search: { mode: "payslip", payslip: id } });
  return (
    <Page title="Import">
      <nav aria-label="Import format" className="mb-4 flex gap-2">
        <Link
          to="/import"
          search={{}}
          className={buttonVariants({
            variant: !reviewing && !receipt && !payroll ? "secondary" : "outline",
          })}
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
        <Link
          to="/import"
          search={{ mode: "payslip" }}
          className={buttonVariants({ variant: payroll ? "secondary" : "outline" })}
        >
          Payslip
        </Link>
      </nav>
      {payroll ? (
        ownerId &&
        (payslip ? (
          <PayslipDetail
            key={`${ownerId}/${payslip}`}
            ownerId={ownerId}
            id={payslip}
            onRemoved={() => showPayslip()}
          />
        ) : (
          <PayslipImport key={ownerId} ownerId={ownerId} onSaved={showPayslip} />
        ))
      ) : receipt ? (
        <SavedReceipt key={receipt} id={receipt} />
      ) : reviewing ? (
        <ReceiptImport showReceipt={(id) => void navigate({ search: { mode: "receipt", receipt: id } })} />
      ) : (
        <ImportWizard />
      )}
    </Page>
  );
}
